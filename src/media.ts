import { all, get, id, run, type Conv } from './db.ts';
import { clock } from './time.ts';
import { config } from './config.ts';

/** Photos and voice notes from customers. They stay in our own database and are never sent to an outside AI service. */
export type MediaKind = 'photo' | 'voice';
export interface Media { kind: MediaKind; mime: string; bytes: Uint8Array }
export const MAX_BYTES = 1_500_000;
export const MAX_PER_CHAT = 12;

/** The type comes from the bytes, never from what the sender claims, because we serve these files back to the desk. */
export function sniff(kind: MediaKind, b: Uint8Array): string | null {
  const at = (i: number, s: string) => [...s].every((ch, k) => b[i + k] === ch.charCodeAt(0));
  if (kind === 'photo') return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'image/jpeg' : null;
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'audio/webm';
  if (at(0, 'OggS')) return 'audio/ogg';
  if (at(4, 'ftyp')) return 'audio/mp4';
  return null;
}

/** Drops EXIF and other metadata blocks, so a photo never carries GPS, also when it was not sent by our own page. */
export function stripJpeg(b: Uint8Array): Uint8Array {
  const keep: Uint8Array[] = [b.subarray(0, 2)];
  let i = 2;
  while (i + 4 <= b.length && b[i] === 0xff && b[i + 1] !== 0xda) {
    const end = i + 2 + (b[i + 2]! << 8) + b[i + 3]!;
    const m = b[i + 1]!;
    if (!((m >= 0xe1 && m <= 0xef && m !== 0xee) || m === 0xfe)) keep.push(b.subarray(i, end));
    i = end;
  }
  keep.push(b.subarray(i));
  return Buffer.concat(keep);
}

export const mediaCount = (conv: string) => get('SELECT count(*) n FROM media WHERE conv=?', conv)!.n as number;
export function saveMedia(c: Conv, msg: number, m: Media) {
  run('INSERT INTO media(id,conv,msg,kind,mime,bytes,at) VALUES(?,?,?,?,?,?,?)', id('med_', 12), c.id, msg, m.kind, m.mime, m.bytes, clock.now());
}
export const mediaOf = (conv: string) =>
  new Map(all('SELECT id,msg,kind FROM media WHERE conv=?', conv).map((r) => [r.msg as number, { id: r.id as string, kind: r.kind as MediaKind }]));
export const loadMedia = (mid: string) => get<{ conv: string; mime: string; bytes: Uint8Array }>('SELECT conv,mime,bytes FROM media WHERE id=?', mid);
/** A photo of someone's gate is only useful until the parcel arrives. */
export const purgeMedia = () => run('DELETE FROM media WHERE at<?', clock.now() - config.mediaKeepDays * 86_400_000).changes;

/** Words read from a sign, made safe to use as a landmark: shop signs carry phone numbers and web addresses the courier does not need. */
export function cleanSign(text: string): string {
  return text
    .replace(/(?:https?:\/\/|www\.)\S+|\S+@\S+/gi, ' ')
    .replace(/\+?\d(?:[\s().-]?\d){6,}/g, ' ')
    .replace(/(?:\b(?:ph|phone|mob|mobile|tel|call|contact)\b|फोन|मोबाइल|मो|போன்|மொபைல்)\s*(?:no\.?)?\s*[:.-]*(?=\s|$)/giu, ' ')
    .replace(/[\r\n]+/g, ', ')
    .replace(/[^\p{L}\p{M}\p{N}\s,.'&/()-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .replace(/(?:\s*,)+/g, ',')
    .replace(/^[\s,.-]+|[\s,.-]+$/g, '')
    .slice(0, 80)
    .trim();
}
