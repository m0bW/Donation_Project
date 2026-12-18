/** NONE data source: pass the signal straight through to onTripSignal subscribers. */
export function request(ctx) {
  return { payload: ctx.arguments };
}

export function response(ctx) {
  return ctx.result;
}
