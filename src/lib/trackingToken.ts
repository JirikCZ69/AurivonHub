import crypto from 'crypto';

/** Nový token zákaznické stránky /track (128 bitů). Dříve vydané kratší tokeny platí dál. */
export const newTrackingToken = () => crypto.randomBytes(16).toString('hex');
