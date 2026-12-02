/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */
import { categoryToFlagName } from '../config/category-options.js';
import { zod } from '../third_party/index.js';
export function defineTool(definition) {
    return definition;
}
export function definePageTool(definition) {
    return (args) => {
        const tool = definition(args);
        return {
            ...tool,
            schema: {
                ...(args.pageIdRouting && !isSlimTool(tool) ? pageIdSchema : {}),
                ...tool.schema,
            },
            pageScoped: true,
        };
    };
}
/**
 * Defines a tool that does not need a browser connection, e.g. a tool that only
 * analyzes local files. Its handler only receives a {@link BrowserlessContext}.
 * Such a tool runs without the context queue (`concurrency: 'none'`) unless
 * the definition sets another value.
 */
export function defineBrowserlessTool(definition) {
    return (args) => {
        return {
            concurrency: 'none',
            ...definition(args),
            browserless: true,
        };
    };
}
export function isPageScopedTool(tool) {
    return 'pageScoped' in tool && tool.pageScoped === true;
}
export function isBrowserlessTool(tool) {
    return 'browserless' in tool && tool.browserless === true;
}
export const CLOSE_PAGE_ERROR = 'The last open page cannot be closed. It is fine to keep it open.';
export const pageIdSchema = {
    pageId: zod.number().describe('Targets a specific page by ID.'),
};
export function zodTransform(transform) {
    return (arg, ctx) => {
        try {
            return transform(arg);
        }
        catch (error) {
            if (error instanceof zod.ZodError) {
                for (const issue of error.issues) {
                    ctx.addIssue({
                        code: 'custom',
                        message: issue.message,
                        path: issue.path,
                    });
                }
            }
            else {
                ctx.addIssue({
                    code: 'custom',
                    message: error instanceof Error ? error.message : String(error),
                });
            }
            return zod.NEVER;
        }
    };
}
export const timeoutSchema = {
    timeout: zod
        .number()
        .int()
        .transform(value => {
        return value <= 0 ? undefined : value;
    })
        .optional()
        .describe(`Maximum wait time in milliseconds. If set to 0, the default timeout will be used.`),
};
const integerStringSchema = zod
    .string()
    .regex(/^[+-]?\d+$/, 'Expected an integer')
    .pipe(zod.coerce.number());
const decimalStringSchema = zod
    .string()
    .regex(/^[+-]?\d+(\.\d+)?$/, 'Expected a number')
    .pipe(zod.coerce.number());
/* eslint-disable @local/enforce-zod-schema */
const geolocationSchema = zod.object({
    latitude: decimalStringSchema.pipe(zod.number().min(-90).max(90)),
    longitude: decimalStringSchema.pipe(zod.number().min(-180).max(180)),
});
const VIEWPORT_FORMAT = '<width>x<height>x<devicePixelRatio>[,mobile][,touch][,landscape]';
const viewportTagSchema = zod.enum(['mobile', 'touch', 'landscape'], {
    error: issue => `Invalid viewport option "${String(issue.input)}". Expected "mobile", "touch", or "landscape" in '${VIEWPORT_FORMAT}'.`,
});
// CDP's Emulation.setDeviceMetricsOverride takes integer width and height.
const viewportSchema = zod.object({
    width: integerStringSchema.pipe(zod.number().int().positive()),
    height: integerStringSchema.pipe(zod.number().int().positive()),
    deviceScaleFactor: decimalStringSchema
        .pipe(zod.number().positive())
        .optional(),
    isMobile: zod.boolean().optional(),
    isLandscape: zod.boolean().optional(),
    hasTouch: zod.boolean().optional(),
});
/* eslint-enable @local/enforce-zod-schema */
export function viewportTransform(arg) {
    if (!arg) {
        return undefined;
    }
    const [dimensions, ...tags] = arg.split(',');
    for (const tag of tags) {
        viewportTagSchema.parse(tag);
    }
    const dimParts = dimensions.split('x');
    if (dimParts.length !== 2 && dimParts.length !== 3) {
        throw new Error(`Invalid viewport dimensions "${dimensions}". Expected format '${VIEWPORT_FORMAT}'.`);
    }
    return viewportSchema.parse({
        width: dimParts[0],
        height: dimParts[1],
        deviceScaleFactor: dimParts[2],
        isMobile: tags.includes('mobile'),
        isLandscape: tags.includes('landscape'),
        hasTouch: tags.includes('touch'),
    });
}
export function geolocationTransform(arg) {
    if (!arg) {
        return undefined;
    }
    const parts = arg.split(',');
    if (parts.length !== 2) {
        throw new Error(`Invalid geolocation "${arg}". Expected '<latitude>,<longitude>'.`);
    }
    return geolocationSchema.parse({
        latitude: parts[0],
        longitude: parts[1],
    });
}
const jsonObjectSchema = zod.record(zod.string(), zod.unknown());
export function jsonObjectTransform(arg) {
    if (!arg) {
        return undefined;
    }
    return jsonObjectSchema.parse(JSON.parse(arg));
}
export function isSlimTool(tool) {
    return Boolean(tool.annotations.conditions?.includes('slim'));
}
/**
 * Slim mode replaces the regular tools with the slim tools.
 */
export function isAvailableInMode(tool, serverArgs) {
    return isSlimTool(tool) === Boolean(serverArgs.slim);
}
/**
 * Returns whether a capability gate is enabled under the given arguments.
 */
export function isCapabilityEnabled(gate, serverArgs) {
    if (Boolean(gate.conditions?.includes('slim')) !== Boolean(serverArgs.slim)) {
        return false;
    }
    if (gate.category && !serverArgs[categoryToFlagName(gate.category)]) {
        return false;
    }
    for (const condition of gate.conditions ?? []) {
        if (!serverArgs[condition]) {
            return false;
        }
    }
    return true;
}
//# sourceMappingURL=ToolDefinition.js.map