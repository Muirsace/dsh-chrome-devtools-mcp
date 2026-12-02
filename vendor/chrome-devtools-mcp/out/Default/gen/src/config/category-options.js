/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */
import { ToolCategory } from '../tools/categories.js';
const categoryOverrides = {
    [ToolCategory.INPUT]: {},
    [ToolCategory.NAVIGATION]: {},
    [ToolCategory.EMULATION]: {},
    [ToolCategory.PERFORMANCE]: {},
    [ToolCategory.NETWORK]: {},
    [ToolCategory.NETWORK_MOCKS]: {
        describe: 'Set to true to include network mocking tools. ' +
            'Changing this option requires restarting the server.',
        offByDefault: true,
        reloadable: false,
    },
    [ToolCategory.DEBUGGING]: {},
    [ToolCategory.MEMORY]: {},
    [ToolCategory.WEBMCP]: {
        describe: 'Set to true to enable WebMCP tools (excluding debugging tools, which are exposed under the third-party developer tools category). Requires Chrome 150+ with the following flag: `--enable-features=WebMCP`',
        offByDefault: true,
    },
    [ToolCategory.EXTENSIONS]: {
        describe: 'Set to true to include tools related to extensions.',
        offByDefault: true,
        reloadable: false,
    },
    [ToolCategory.THIRD_PARTY]: {
        describe: 'Set to true to enable third-party developer tools exposed by the inspected page itself (via WebMCP or devtoolstooldiscovery)',
        offByDefault: true,
    },
    [ToolCategory.PWA]: {
        describe: 'Set to true to include tools for automating Progressive Web Apps (install, launch, uninstall, and OS state). This feature is only supported with a pipe connection; autoConnect, browserUrl, and wsEndpoint are not supported.',
        offByDefault: true,
    },
    [ToolCategory.WEBAUTHN]: {
        describe: 'Set to true to include a tool that manages virtual WebAuthn authenticators, for testing passkey and security key flows.',
        offByDefault: true,
    },
};
function createOption(category) {
    const overrides = categoryOverrides[category];
    const describe = overrides.offByDefault
        ? `Set to true to include tools related to ${category}.`
        : `Set to false to exclude tools related to ${category}.`;
    return {
        type: 'boolean',
        describe,
        reloadable: true,
        ...overrides,
        // Off-by-default categories have no default so that they stay unset unless
        // passed explicitly. This keeps them out of conflict checks.
        ...(overrides.offByDefault ? {} : { default: true }),
    };
}
export function categoryToFlagName(category) {
    return `category${category.charAt(0).toUpperCase()}${category.slice(1)}`;
}
export function getCategoryOptions() {
    const options = {};
    for (const category of Object.values(ToolCategory)) {
        const flagName = categoryToFlagName(category);
        options[flagName] = createOption(category);
    }
    return options;
}
export function getCategoryOptionsForViaCli() {
    const options = getCategoryOptions();
    for (const category of getOffByDefaultCategories()) {
        // PWA tools need a pipe connection, so they conflict with connect options.
        if (category === ToolCategory.PWA) {
            continue;
        }
        const flagName = categoryToFlagName(category);
        options[flagName] = {
            ...options[flagName],
            default: true,
        };
    }
    return options;
}
export function isCategoryOffByDefault(category) {
    const flagName = categoryToFlagName(category);
    const option = getCategoryOptions()[flagName];
    return !('default' in option) || option.default !== true;
}
export function getOffByDefaultCategories() {
    const result = [];
    for (const category of Object.values(ToolCategory)) {
        if (isCategoryOffByDefault(category)) {
            result.push(category);
        }
    }
    return result;
}
//# sourceMappingURL=category-options.js.map