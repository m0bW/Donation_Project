/**
 * Just enough of Express to run local-server/ inside the browser: routes with :params, middleware,
 * JSON answers and one kind of open stream (the live delivery events).
 */
type Next = () => void;
type Handler = (req: DemoRequest, res: DemoResponse, next: Next) => unknown;

export interface DemoCall {
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: unknown;
  /** Called for each piece of a stream; without it a stream just ends up as text. */
  onChunk?: (text: string) => void;
}

export interface DemoAnswer {
  status: number;
  text: string;
  /** Ends an open stream. */
  close: () => void;
}

class DemoRequest {
  params: Record<string, string> = {};
  query: Record<string, string>;
  path: string;
  method: string;
  body: unknown;
  private closers: (() => void)[] = [];
  constructor(private call: DemoCall) {
    const url = new URL(call.url, 'http://demo.invalid');
    this.path = url.pathname;
    this.query = Object.fromEntries(url.searchParams);
    this.method = call.method.toUpperCase();
    this.body = call.body ?? {};
  }
  header(name: string) {
    return Object.entries(this.call.headers ?? {}).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1];
  }
  on(_event: 'close', fn: () => void) {
    this.closers.push(fn);
  }
  close = () => this.closers.splice(0).forEach((fn) => fn());
}

class DemoResponse {
  headersSent = false;
  private code = 200;
  constructor(
    private finish: (status: number, text: string) => void,
    private onChunk?: (text: string) => void,
  ) {}
  status(code: number) {
    this.code = code;
    return this;
  }
  setHeader() {
    return this;
  }
  flushHeaders() {
    this.send('');
  }
  /** Turned into text straight away, as a real server would, so pages never hold the live data itself. */
  json(value: unknown) {
    return this.send(JSON.stringify(value) ?? '');
  }
  send(body: unknown) {
    if (this.headersSent) return this;
    this.headersSent = true;
    this.finish(this.code, typeof body === 'string' ? body : '');
    return this;
  }
  write(text: string) {
    this.onChunk?.(text);
    return true;
  }
}

interface Layer {
  method?: string;
  match?: RegExp;
  handlers: Handler[];
}

function matcher(path: string) {
  return new RegExp(`^${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`);
}

export default function express() {
  const layers: Layer[] = [];
  const route =
    (method: string) =>
    (path: string, ...handlers: Handler[]) =>
      void layers.push({ method, match: matcher(path), handlers });

  return {
    use: (...handlers: Handler[]) => void layers.push({ handlers }),
    get: route('GET'),
    post: route('POST'),
    put: route('PUT'),
    patch: route('PATCH'),
    delete: route('DELETE'),

    handle(call: DemoCall): Promise<DemoAnswer> {
      return new Promise((resolve) => {
        const req = new DemoRequest(call);
        const res = new DemoResponse((status, text) => resolve({ status, text, close: req.close }), call.onChunk);
        const steps = layers.flatMap((layer) => {
          if (layer.method && layer.method !== req.method) return [];
          const found = layer.match ? layer.match.exec(req.path) : true;
          if (!found) return [];
          const params = found === true ? null : Object.fromEntries(Object.entries(found.groups ?? {}).map(([k, v]) => [k, decodeURIComponent(v)]));
          return layer.handlers.map((handler) => ({ handler, params }));
        });
        const run = async (i: number): Promise<void> => {
          const step = steps[i];
          if (!step) return void res.status(404).json({ error: 'Not found.' });
          if (step.params) req.params = step.params;
          let went = false;
          await step.handler(req, res, () => (went = true));
          if (went) await run(i + 1);
        };
        run(0).catch((err) => {
          console.error('Demo request failed', call.method, call.url, err);
          res.status(500).json({ error: 'Something went wrong in the demo. Press Start over.' });
        });
      });
    },
  };
}

express.json = () => (_req: DemoRequest, _res: DemoResponse, next: Next) => next();

export type DemoApp = ReturnType<typeof express>;
