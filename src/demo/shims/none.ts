/** Server-only parts (cors, the AWS SDK helpers) that the browser demo never calls. */
export default () => (_req: unknown, _res: unknown, next: () => void) => next();
