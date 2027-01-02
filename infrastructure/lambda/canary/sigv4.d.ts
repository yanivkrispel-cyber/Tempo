/** Headers for a SigV4-signed GET of a Lambda Function URL (sigv4.js). */
export function signedGetHeaders(
  url: string,
  credentials: { accessKeyId: string; secretAccessKey: string; sessionToken?: string },
  region: string,
  now?: Date
): Record<string, string>;
