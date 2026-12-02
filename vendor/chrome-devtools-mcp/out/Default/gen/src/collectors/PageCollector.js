/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */
import { FakeIssuesManager } from '../devtools/DevtoolsUtils.js';
import { DevTools, FrameEvent, } from '../third_party/browser.js';
import { createIdGenerator, stableIdSymbol, } from '../utils/id.js';
import { logger } from '../utils/logger.js';
import { DEFAULT_MAX_NAVIGATION_SAVED } from './constants.js';
export class UncaughtError {
    details;
    targetId;
    session;
    /**
     * True when the exception was thrown by another target than the page that
     * reported it, such as a dedicated worker. The page's DevTools universe
     * cannot resolve the scripts of that target.
     */
    fromOtherTarget;
    constructor(details, targetId, session, fromOtherTarget = false) {
        this.details = details;
        this.targetId = targetId;
        this.session = session;
        this.fromOtherTarget = fromOtherTarget;
    }
    /**
     * Builds an `UncaughtError` from a Puppeteer `exception` event, or returns
     * `undefined` when the raw exception details are not available.
     */
    static fromException(exception, targetId, session) {
        const details = 
        // @ts-expect-error use internal Puppeteer API to get raw exception details.
        exception._rawExceptionDetails();
        if (!details) {
            return undefined;
        }
        const handle = exception.handle();
        // Keep the exception object alive so its stack and cause resolve later.
        handle?.move();
        // Exceptions of dedicated workers are forwarded to the page. Their objects
        // and scripts belong to the worker session and target, not the page.
        const handleSession = 
        // @ts-expect-error use internal Puppeteer API to get the handle session.
        handle?.client ?? session;
        if (handleSession === session) {
            return new UncaughtError(details, targetId, session);
        }
        let handleTargetId = targetId;
        try {
            // @ts-expect-error use internal Puppeteer API to get target ID
            handleTargetId = handleSession.target()._targetId;
        }
        catch {
            // `target()` throws for a session without a target; keep the given target.
        }
        return new UncaughtError(details, handleTargetId, handleSession, true);
    }
}
export class PageCollector {
    pptrPage;
    #listeners;
    #pendingSameDocumentNavigation = false;
    #frameNavigatedWithinDocumentTarget;
    maxNavigationSaved;
    /**
     * This maps a Page to a list of navigations with a sub-list
     * of all collected resources.
     * The newer navigations come first.
     */
    storage = [[]];
    constructor(page, listeners, { maxResourcesPerNavigation, maxNavigationSaved = DEFAULT_MAX_NAVIGATION_SAVED, } = {}) {
        this.pptrPage = page;
        this.maxNavigationSaved = maxNavigationSaved;
        this.#attachFrameNavigatedWithinDocumentListener();
        const idGenerator = createIdGenerator();
        const listenerMap = listeners(value => {
            const withId = value;
            withId[stableIdSymbol] = idGenerator();
            this.storage[0].push(withId);
            if (maxResourcesPerNavigation !== undefined &&
                this.storage[0].length > maxResourcesPerNavigation) {
                this.storage[0].splice(0, this.storage[0].length - maxResourcesPerNavigation);
            }
        });
        listenerMap['framenavigated'] = (frame) => {
            // Only split the storage on main frame navigation
            if (frame !== this.pptrPage.mainFrame()) {
                return;
            }
            // Re-attach the listener to the current main frame: a cross-document
            // navigation may have replaced the frame object, so the reference
            // captured at construction time would be stale.
            this.#attachFrameNavigatedWithinDocumentListener();
            // Same-document (SPA) navigations also emit `framenavigated`, but they
            // must not rotate the retained history. Puppeteer emits
            // `FrameNavigatedWithinDocument` right before `FrameNavigated` for such
            // navigations, so consume the flag here to skip the split.
            if (this.#pendingSameDocumentNavigation) {
                this.#pendingSameDocumentNavigation = false;
                return;
            }
            this.splitAfterNavigation();
        };
        for (const [name, listener] of Object.entries(listenerMap)) {
            this.pptrPage.on(name, listener);
        }
        this.#listeners = listenerMap;
    }
    dispose() {
        this.#detachFrameNavigatedWithinDocumentListener();
        if (this.#listeners) {
            for (const [name, listener] of Object.entries(this.#listeners)) {
                this.pptrPage.off(name, listener);
            }
        }
    }
    // Puppeteer emits this right before the page-level navigation event for
    // same-document (SPA) navigations, which lets `framenavigated` skip the
    // history rotation for those navigations.
    #onFrameNavigatedWithinDocument = () => {
        this.#pendingSameDocumentNavigation = true;
    };
    #attachFrameNavigatedWithinDocumentListener() {
        this.#detachFrameNavigatedWithinDocumentListener();
        this.#frameNavigatedWithinDocumentTarget = this.pptrPage.mainFrame();
        this.#frameNavigatedWithinDocumentTarget.on(FrameEvent.FrameNavigatedWithinDocument, this.#onFrameNavigatedWithinDocument);
    }
    #detachFrameNavigatedWithinDocumentListener() {
        if (this.#frameNavigatedWithinDocumentTarget) {
            this.#frameNavigatedWithinDocumentTarget.off(FrameEvent.FrameNavigatedWithinDocument, this.#onFrameNavigatedWithinDocument);
            this.#frameNavigatedWithinDocumentTarget = undefined;
        }
    }
    splitAfterNavigation() {
        // Add the latest navigation first
        this.storage.unshift([]);
        this.storage.splice(this.maxNavigationSaved);
    }
    getData(includePreservedData) {
        if (!includePreservedData) {
            return this.storage[0];
        }
        const data = [];
        for (let index = this.maxNavigationSaved; index >= 0; index--) {
            if (this.storage[index]) {
                data.push(...this.storage[index]);
            }
        }
        return data;
    }
    getIdForResource(resource) {
        return resource[stableIdSymbol] ?? -1;
    }
    getById(stableId) {
        const item = this.find(item => item[stableIdSymbol] === stableId);
        if (!item) {
            throw new Error('Request not found for selected page');
        }
        return item;
    }
    find(filter) {
        for (const navigation of this.storage) {
            const item = navigation.find(filter);
            if (item) {
                return item;
            }
        }
        return;
    }
}
export class ConsoleCollector extends PageCollector {
    static MAX_MESSAGES_PER_NAVIGATION = 10_000;
    #subscriber;
    constructor(page, listeners, { maxResourcesPerNavigation = ConsoleCollector.MAX_MESSAGES_PER_NAVIGATION, maxNavigationSaved, } = {}) {
        super(page, listeners, { maxResourcesPerNavigation, maxNavigationSaved });
        this.#subscriber = new PageEventSubscriber(this.pptrPage);
        this.#subscriber.subscribe();
    }
    dispose() {
        super.dispose();
        this.#subscriber?.unsubscribe();
    }
}
class PageEventSubscriber {
    #issueManager = new FakeIssuesManager();
    #issueAggregator = new DevTools.IssueAggregator(this.#issueManager);
    #seenKeys = new Set();
    #seenIssues = new Set();
    #page;
    #pendingSameDocumentNavigation = false;
    #frameNavigatedWithinDocumentTarget;
    constructor(page) {
        this.#page = page;
    }
    #resetIssueAggregator() {
        this.#issueManager = new FakeIssuesManager();
        if (this.#issueAggregator) {
            this.#issueAggregator.removeEventListener("AggregatedIssueUpdated" /* DevTools.IssueAggregatorEvents.AGGREGATED_ISSUE_UPDATED */, this.#onAggregatedIssue);
        }
        this.#issueAggregator = new DevTools.IssueAggregator(this.#issueManager);
        this.#issueAggregator.addEventListener("AggregatedIssueUpdated" /* DevTools.IssueAggregatorEvents.AGGREGATED_ISSUE_UPDATED */, this.#onAggregatedIssue);
    }
    subscribe() {
        this.#resetIssueAggregator();
        this.#page.on('framenavigated', this.#onFrameNavigated);
        this.#page.on('issue', this.#onIssueAdded);
        this.#page.on('exception', this.#onException);
        this.#attachFrameNavigatedWithinDocumentListener();
    }
    unsubscribe() {
        this.#seenKeys.clear();
        this.#seenIssues.clear();
        this.#detachFrameNavigatedWithinDocumentListener();
        this.#page.off('framenavigated', this.#onFrameNavigated);
        this.#page.off('issue', this.#onIssueAdded);
        this.#page.off('exception', this.#onException);
        if (this.#issueAggregator) {
            this.#issueAggregator.removeEventListener("AggregatedIssueUpdated" /* DevTools.IssueAggregatorEvents.AGGREGATED_ISSUE_UPDATED */, this.#onAggregatedIssue);
        }
    }
    #onAggregatedIssue = (event) => {
        if (this.#seenIssues.has(event.data)) {
            return;
        }
        this.#seenIssues.add(event.data);
        this.#page.emit('devtoolsAggregatedIssue', event.data);
    };
    #onException = (exception) => {
        // Read at event time: prerender activation swaps the page session.
        // @ts-expect-error use existing CDP client (internal Puppeteer API).
        const pageSession = this.#page._client();
        const error = UncaughtError.fromException(exception, 
        // @ts-expect-error use internal Puppeteer API to get target ID
        pageSession.target()._targetId, pageSession);
        if (error) {
            this.#page.emit('uncaughtError', error);
        }
    };
    // On navigation, we reset issue aggregation.
    #onFrameNavigated = (frame) => {
        // Only split the storage on main frame navigation
        if (frame !== frame.page().mainFrame()) {
            return;
        }
        // Re-attach the listener to the current main frame: a cross-document
        // navigation may have replaced the frame object, so the reference
        // captured at construction time would be stale.
        this.#attachFrameNavigatedWithinDocumentListener();
        if (this.#pendingSameDocumentNavigation) {
            this.#pendingSameDocumentNavigation = false;
            return;
        }
        this.#seenKeys.clear();
        this.#seenIssues.clear();
        this.#resetIssueAggregator();
    };
    // Puppeteer emits this right before the page-level navigation event for
    // same-document (SPA) navigations, which lets `framenavigated` skip the
    // issue aggregation reset for those navigations.
    #onFrameNavigatedWithinDocument = () => {
        this.#pendingSameDocumentNavigation = true;
    };
    #attachFrameNavigatedWithinDocumentListener() {
        this.#detachFrameNavigatedWithinDocumentListener();
        this.#frameNavigatedWithinDocumentTarget = this.#page.mainFrame();
        this.#frameNavigatedWithinDocumentTarget.on(FrameEvent.FrameNavigatedWithinDocument, this.#onFrameNavigatedWithinDocument);
    }
    #detachFrameNavigatedWithinDocumentListener() {
        if (this.#frameNavigatedWithinDocumentTarget) {
            this.#frameNavigatedWithinDocumentTarget.off(FrameEvent.FrameNavigatedWithinDocument, this.#onFrameNavigatedWithinDocument);
            this.#frameNavigatedWithinDocumentTarget = undefined;
        }
    }
    #onIssueAdded = (inspectorIssue) => {
        try {
            // @ts-expect-error The types are mismatched but they
            // are coming from CDP
            if (!DevTools.isIssueCodeSupported(inspectorIssue.code)) {
                return;
            }
            const issue = DevTools.createIssuesFromProtocolIssue(null, 
            // @ts-expect-error Protocol types diverge.
            inspectorIssue)[0];
            if (!issue) {
                logger?.('No issue mapping for the issue: ', inspectorIssue.code);
                return;
            }
            const primaryKey = issue.primaryKey();
            if (this.#seenKeys.has(primaryKey)) {
                return;
            }
            this.#seenKeys.add(primaryKey);
            this.#issueManager.dispatchEventToListeners("IssueAdded" /* DevTools.IssuesManagerEvents.ISSUE_ADDED */, {
                issue,
                // @ts-expect-error We don't care that issues model is null
                issuesModel: null,
            });
        }
        catch (error) {
            logger?.('Error creating a new issue', error);
        }
    };
}
export class NetworkCollector extends PageCollector {
    static MAX_REQUESTS_PER_NAVIGATION = 1_000;
    /** The navigation request that started the latest navigation, if any. */
    #navigationRequest;
    constructor(page, { maxResourcesPerNavigation = NetworkCollector.MAX_REQUESTS_PER_NAVIGATION, maxNavigationSaved, } = {}, listeners = collect => {
        return {
            request: req => {
                // With the debugger `createTargetUniverse()` starts, initiator stacks
                // carry up to 32 async parents, which no tool reads.
                const stack = req.initiator()?.stack;
                if (stack) {
                    delete stack.parent;
                }
                collect(req);
            },
        };
    }) {
        super(page, listeners, { maxResourcesPerNavigation, maxNavigationSaved });
    }
    splitAfterNavigation() {
        const requests = this.storage[0];
        // A navigation without a request, such as a back/forward cache restore or
        // about:blank, must not claim the request of the previous navigation.
        const lastRequestIdx = requests.findLastIndex(request => {
            return (request !== this.#navigationRequest &&
                request.frame() === this.pptrPage.mainFrame() &&
                request.isNavigationRequest());
        });
        // Keep all requests since the last navigation request including that
        // navigation request itself.
        // Keep the reference
        if (lastRequestIdx !== -1) {
            this.#navigationRequest = requests[lastRequestIdx];
            const fromCurrentNavigation = requests.splice(lastRequestIdx);
            this.storage.unshift(fromCurrentNavigation);
        }
        else {
            this.#navigationRequest = undefined;
            this.storage.unshift([]);
        }
        this.storage.splice(this.maxNavigationSaved);
    }
}
//# sourceMappingURL=PageCollector.js.map