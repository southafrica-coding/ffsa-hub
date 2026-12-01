import sharp from "sharp";

/** True when the opaque pixels of a logo are mostly light (e.g. a white
 *  wordmark). Used to pick a contrasting ground — light marks go on
 *  black, not on the old cream panel. */
export async function logoIsLight(input: Buffer): Promise<boolean> {
  try {
    const { data, info } = await sharp(input)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const channels = info.channels;
    let sum = 0;
    let count = 0;
    let light = 0;
    let dark = 0;
    for (let i = 0; i < data.length; i += channels) {
      const a = channels === 4 ? data[i + 3] : 255;
      if (a < 128) continue;
      const y = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      sum += y;
      count += 1;
      if (y >= 200) light += 1;
      else if (y <= 80) dark += 1;
    }
    if (count === 0) return false;
    const mean = sum / count;
    if (light > dark * 2 && light / count > 0.35) return true;
    return mean >= 200;
  } catch {
    return false;
  }
}
