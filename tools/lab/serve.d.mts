import type { Server } from "node:http";

export declare const LAB_ROOT: string;
export declare function createLabServer(root?: string): Server;
export declare function startLabServer(options?: {
  port?: number;
  root?: string;
}): Promise<{ server: Server; port: number; baseUrl: string; close: () => Promise<void> }>;
