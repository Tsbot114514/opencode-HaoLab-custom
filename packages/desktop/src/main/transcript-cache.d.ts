import { type TranscriptEntry } from "../../../app/src/context/global-sync/transcript-cache";
export declare function createTranscriptAuthority(storage: {
    get: (scope: string) => unknown;
    set: (scope: string, value: string) => void;
}, budget?: number, limit?: number): {
    read(scope: string, client: number, indexOnly?: boolean): string;
    open(scope: string, client: number): {
        owner: string;
    };
    readPage(scope: string, client: number, token: string, directory: string, sessionID: string, before?: string | undefined): {
        directory: string;
        sessionID: string;
        session: import("@opencode-ai/sdk/v2").Message[];
        part: {
            id: string;
            part: import("@opencode-ai/sdk/v2").Part[];
        }[];
        cursor: string | undefined;
        complete: boolean;
        updated: number | undefined;
    } | TranscriptEntry | undefined;
    acquire(scope: string, client: number, token: string, directory: string, sessionID: string): {
        token: `${string}-${string}-${string}-${string}-${string}`;
        epoch: number;
        revalidate: boolean;
    } | undefined;
    mutate(scope: string, client: number, token: string, operations: unknown): void;
    delete(scope: string): void;
    release(client: number): void;
};
