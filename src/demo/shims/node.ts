import policyText from '../../../shared/policies/capeofcare.cedar?raw';

/** node:fs, node:path and node:url for the browser demo. The only file the server reads is the Cedar policy. */
export const readFileSync = () => policyText;
export const fileURLToPath = (url: URL | string) => String(url);
export default {};
