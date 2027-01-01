import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = resolve(fileURLToPath(new URL(".", import.meta.url)));
export const LAB_ROOT = resolve(HERE, "../../public/lab");

const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

function resolveRequestPath(root, requestUrl) {
  const url = new URL(requestUrl, "http://127.0.0.1");
  let pathname = decodeURIComponent(url.pathname);
  if (pathname.endsWith("/")) pathname += "index.html";
  const target = normalize(join(root, pathname));
  if (target !== root && !target.startsWith(root + sep)) return null;
  return target;
}

export function createLabServer(root = LAB_ROOT) {
  return createServer(async (request, response) => {
    try {
      if (request.method !== "GET" && request.method !== "HEAD") {
        response.writeHead(405, { "content-type": "text/plain; charset=utf-8" });
        response.end("Method not allowed");
        return;
      }
      const target = resolveRequestPath(root, request.url ?? "/");
      if (target === null) {
        response.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
        response.end("Forbidden");
        return;
      }
      let filePath = target;
      try {
        const info = await stat(filePath);
        if (info.isDirectory()) filePath = join(filePath, "index.html");
      } catch {
        response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
        response.end("Not found");
        return;
      }
      const body = await readFile(filePath);
      response.writeHead(200, {
        "content-type": CONTENT_TYPES[extname(filePath).toLowerCase()] ?? "application/octet-stream",
        "cache-control": "no-store",
      });
      response.end(request.method === "HEAD" ? undefined : body);
    } catch (error) {
      response.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
      response.end(`Server error: ${error instanceof Error ? error.message : "unknown"}`);
    }
  });
}

export async function startLabServer({ port = 0, root = LAB_ROOT } = {}) {
  const server = createLabServer(root);
  await new Promise((resolveListen) => server.listen(port, "127.0.0.1", resolveListen));
  const address = server.address();
  const actualPort = typeof address === "object" && address !== null ? address.port : port;
  return {
    server,
    port: actualPort,
    baseUrl: `http://127.0.0.1:${actualPort}`,
    close: () => new Promise((resolveClose) => server.close(() => resolveClose())),
  };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const args = process.argv.slice(2);
  let port = Number(process.env.LAB_PORT ?? 4317);
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === "--port" && args[index + 1]) port = Number(args[index + 1]);
  }
  const running = await startLabServer({ port });
  console.log(`EchoLogic lab apps: ${running.baseUrl}/`);
  console.log(`  Shopping checkout: ${running.baseUrl}/shopping/`);
  console.log(`  Booking wizard:    ${running.baseUrl}/booking/`);
}
