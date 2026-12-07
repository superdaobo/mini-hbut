export declare const ATS_KEY: string
export declare const LOCAL_NETWORKING_KEY: string
export declare function hasLocalNetworkingEnabled(xml: string): boolean
export declare function upsertLocalNetworking(xml: string): { xml: string; changed: boolean }
