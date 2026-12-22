const APP_ONLY_PROVIDERS = new Set(["zcode-start", "zc-start", "zcode-cn-start", "zc-cn-start"]);

/** Raw explicit Start addresses must not be hidden by an alias or provider override. */
export function isZCodeAppOnlyTarget(modelAddress: string, providerId?: string | null): boolean {
  const slash = modelAddress.indexOf("/");
  return (
    (slash > 0 && APP_ONLY_PROVIDERS.has(modelAddress.slice(0, slash))) ||
    (typeof providerId === "string" && APP_ONLY_PROVIDERS.has(providerId))
  );
}

type Decision = { kind: "app-only" } | { kind: "route"; provider: string };

/** OmniRoute is an API client, so the official-app-only Start plan cannot be probed. */
export function resolveZCodeApiProvider(
  requestedProvider: string,
  credentialProvider: string
): Decision {
  if (APP_ONLY_PROVIDERS.has(requestedProvider) || APP_ONLY_PROVIDERS.has(credentialProvider)) {
    return { kind: "app-only" };
  }
  if (credentialProvider === "zcode" || credentialProvider === "zc") {
    return { kind: "route", provider: "zcode-individual" };
  }
  return { kind: "route", provider: credentialProvider };
}
