/** Exact native versions reviewed for restricted startup and live task RPC. */
const REVIEWED_PI_VERSIONS = new Set([
  "1.4.0",
  "1.5.0",
  "1.7.0",
  "1.10.0",
  "1.11.0",
]);

export function isReviewedPiVersion(version?: string): boolean {
  return version !== undefined && REVIEWED_PI_VERSIONS.has(version);
}
