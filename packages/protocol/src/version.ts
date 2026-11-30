/**
 * Protocol versioning.
 *
 * The envelope carries a *minor* version (`'0.1'`). Peers negotiate by minor version:
 * a peer that implements a newer minor accepts the older one, and any major mismatch is
 * refused with a clear message (spec/protocol/README.md "Versioning").
 */

/** Version implemented by this package, as sent in every envelope's `v`. */
export const PROTOCOL_VERSION = '0.1';

/** Major version of {@link PROTOCOL_VERSION}. */
export const PROTOCOL_MAJOR = Number(PROTOCOL_VERSION.split('.')[0]);

/** Format of a version string on the wire: `<major>.<minor>`. */
export const VERSION_PATTERN = /^\d+\.\d+$/;

export type VersionCheck =
  | { readonly ok: true; readonly peer: string; readonly compat: 'exact' | 'older' | 'newer' }
  | {
      readonly ok: false;
      readonly error: 'bad_version' | 'major_mismatch';
      readonly message: string;
    };

/**
 * Decide whether a peer's advertised version can be talked to.
 *
 * - same major → accepted (exact, older or newer minor; unknown fields are ignored and
 *   unknown message types are expected to be ignored or answered with an error);
 * - different major → refused, so callers can surface a clear message instead of
 *   half-working.
 */
export function checkVersion(peer: string): VersionCheck {
  if (!VERSION_PATTERN.test(peer)) {
    return { ok: false, error: 'bad_version', message: `Not a protocol version: ${peer}` };
  }
  const [majorText, minorText] = peer.split('.') as [string, string];
  const major = Number(majorText);
  const minor = Number(minorText);
  if (major !== PROTOCOL_MAJOR) {
    return {
      ok: false,
      error: 'major_mismatch',
      message:
        `This peer speaks protocol ${PROTOCOL_VERSION}; the other side speaks ${peer}. ` +
        'Why they are incompatible: the major version changed, which is a breaking change.',
    };
  }
  const ours = Number(PROTOCOL_VERSION.split('.')[1]);
  const compat = minor === ours ? 'exact' : minor < ours ? 'older' : 'newer';
  return { ok: true, peer, compat };
}
