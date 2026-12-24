import { createHash, generateKeyPairSync, type KeyObject, randomBytes, sign } from "node:crypto";
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/browser";

type Value = string | number | Buffer | Map<string | number, Value>;

const USER_IS_THERE = 0x01;
const IS_REALLY_THEM = 0x04;
const HAS_NEW_KEY = 0x40;

/**
 * A phone with Face ID, for tests. It makes real keys and signatures, so the server's checks really run.
 */
export class PretendDevice {
  /**
   * What it says about itself. Change these to see if the server notices.
   */
  origin: string;
  checksFace = true;
  #keys = new Map<string, { privateKey: KeyObject; userHandle: string }>();

  constructor(origin: string) {
    this.origin = origin;
  }

  makePasskey(options: PublicKeyCredentialCreationOptionsJSON): RegistrationResponseJSON {
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const credentialId = randomBytes(16);
    const id = credentialId.toString("base64url");
    this.#keys.set(id, { privateKey, userHandle: options.user.id });

    const { x, y } = publicKey.export({ format: "jwk" });
    const coseKey = new Map<number, Value>([
      [1, 2], // an elliptic curve key
      [3, -7], // for ES256
      [-1, 1], // on P-256
      [-2, Buffer.from(x!, "base64url")],
      [-3, Buffer.from(y!, "base64url")],
    ]);
    const idLength = Buffer.from([0, credentialId.length]);
    const newKey = Buffer.concat([Buffer.alloc(16), idLength, credentialId, encodeCbor(coseKey)]);
    const attestation = new Map<string, Value>([
      ["fmt", "none"],
      ["attStmt", new Map()],
      ["authData", Buffer.concat([this.#describeCheck(options.rp.id!, HAS_NEW_KEY), newKey])],
    ]);
    return {
      id,
      rawId: id,
      type: "public-key",
      clientExtensionResults: {},
      response: {
        clientDataJSON: this.#describePage("webauthn.create", options.challenge).toString("base64url"),
        attestationObject: encodeCbor(attestation).toString("base64url"),
        transports: ["internal"],
      },
    };
  }

  /**
   * Signs in with the newest passkey it has.
   */
  signIn(options: PublicKeyCredentialRequestOptionsJSON): AuthenticationResponseJSON {
    const [id, { privateKey, userHandle }] = [...this.#keys].at(-1)!;
    const authenticatorData = this.#describeCheck(options.rpId!);
    const clientData = this.#describePage("webauthn.get", options.challenge);
    const signature = sign("sha256", Buffer.concat([authenticatorData, hash(clientData)]), privateKey);
    return {
      id,
      rawId: id,
      type: "public-key",
      clientExtensionResults: {},
      response: {
        clientDataJSON: clientData.toString("base64url"),
        authenticatorData: authenticatorData.toString("base64url"),
        signature: signature.toString("base64url"),
        userHandle,
      },
    };
  }

  #describePage(type: string, challenge: string): Buffer {
    return Buffer.from(JSON.stringify({ type, challenge, origin: this.origin, crossOrigin: false }));
  }

  #describeCheck(siteName: string, extraFlags = 0): Buffer {
    const flags = USER_IS_THERE | (this.checksFace ? IS_REALLY_THEM : 0) | extraFlags;
    return Buffer.concat([hash(Buffer.from(siteName)), Buffer.from([flags]), Buffer.alloc(4)]);
  }
}

function hash(data: Buffer): Buffer {
  return createHash("sha256").update(data).digest();
}

/**
 * Writes CBOR, the format devices answer in. Just the parts a passkey needs.
 */
function encodeCbor(value: Value): Buffer {
  const encodeHead = (kind: number, size: number) => {
    if (size < 24) return Buffer.from([(kind << 5) | size]);
    if (size < 256) return Buffer.from([(kind << 5) | 24, size]);
    return Buffer.from([(kind << 5) | 25, size >> 8, size & 0xff]);
  };
  if (typeof value === "number") return value >= 0 ? encodeHead(0, value) : encodeHead(1, -1 - value);
  if (typeof value === "string") return Buffer.concat([encodeHead(3, value.length), Buffer.from(value)]);
  if (Buffer.isBuffer(value)) return Buffer.concat([encodeHead(2, value.length), value]);
  const entries = [...value].flatMap(([key, item]) => [encodeCbor(key), encodeCbor(item)]);
  return Buffer.concat([encodeHead(5, value.size), ...entries]);
}
