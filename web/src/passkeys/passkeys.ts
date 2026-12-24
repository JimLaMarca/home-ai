import {
  browserSupportsWebAuthn,
  type PublicKeyCredentialCreationOptionsJSON,
  startAuthentication,
  startRegistration,
  WebAuthnError,
} from "@simplewebauthn/browser";
import { queryOptions } from "@tanstack/react-query";
import { homeApi } from "#shared/home-client.ts";
import { getPasskeyName } from "#shared/passkey-name.ts";
import { readReply, readSignedInReply } from "#shared/request.ts";

/**
 * How you can sign in on this device, at this address.
 */
export const signInOptionsQuery = queryOptions({
  queryKey: ["sign-in-options"],
  queryFn: async () => {
    const options = await readReply(homeApi["sign-in-options"].$get());
    return { ...options, passkeys: options.passkeys && browserSupportsWebAuthn() };
  },
  staleTime: Number.POSITIVE_INFINITY,
});

/**
 * Signs in with a passkey. The server sets the cookie.
 *
 * @throws a message for the person if it didn't work, or they closed it
 */
export async function signInWithPasskey(): Promise<void> {
  const optionsJSON = await readReply(homeApi["passkey-sign-in"].start.$post());
  const answer = await askDevice(() => startAuthentication({ optionsJSON }));
  try {
    await readReply(homeApi["passkey-sign-in"].finish.$post({ json: { answer } }));
  } catch (error) {
    await forgetOldPasskey(answer.id);
    throw error;
  }
}

/**
 * Adds a passkey to the account you're signed in to.
 *
 * @returns your passkeys, with the new one
 */
export async function addPasskey() {
  const answer = await makePasskey(await readSignedInReply(homeApi["my-passkeys"].start.$post()));
  return readSignedInReply(homeApi["my-passkeys"].finish.$post({ json: { answer } }));
}

/**
 * Sets up a passkey from an invite or a reset link, and signs you in.
 *
 * @param optionsJSON what the server answered when it checked the link
 */
export async function finishPasskeySetup(optionsJSON: PublicKeyCredentialCreationOptionsJSON): Promise<void> {
  const answer = await makePasskey(optionsJSON);
  await readReply(homeApi.links["finish-passkey"].$post({ json: { answer } }));
}

function makePasskey(optionsJSON: PublicKeyCredentialCreationOptionsJSON) {
  return askDevice(() => startRegistration({ optionsJSON }));
}

/**
 * Shows the device's own Face ID or passkey window, and explains what went wrong in plain words.
 */
async function askDevice<Answer>(ask: () => Promise<Answer>): Promise<Answer> {
  try {
    return await ask();
  } catch (error) {
    if (error instanceof WebAuthnError && error.code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED")
      throw new Error("This device can already sign in to your account.");
    // Browsers don't say if you closed the window, waited too long, or have nothing saved for this site.
    if ((error as Error).name === "NotAllowedError")
      throw new Error(`That was canceled, or ${getPasskeyName()} isn't set up for this site yet.`);
    throw error;
  }
}

/**
 * Tells the device that the server doesn't know a passkey, like one from before a reset, so it can stop offering
 * it. Not every browser can do this yet.
 */
async function forgetOldPasskey(credentialId: string): Promise<void> {
  const { signalUnknownCredential } = PublicKeyCredential as unknown as {
    signalUnknownCredential?: (details: { rpId: string; credentialId: string }) => Promise<void>;
  };
  await signalUnknownCredential
    ?.call(PublicKeyCredential, { rpId: window.location.hostname, credentialId })
    .catch(() => {});
}
