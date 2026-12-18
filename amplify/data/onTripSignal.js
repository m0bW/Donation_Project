import { extensions, util } from '@aws-appsync/utils';

/** Subscribers only get signals for the delivery they are looking at. */
export function request() {
  return { payload: null };
}

export function response(ctx) {
  extensions.setSubscriptionFilter(
    util.transform.toSubscriptionFilter({ requestId: { eq: ctx.args.requestId } }),
  );
  return null;
}
