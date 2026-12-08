/** Vercel entry point: every /api/* request comes here (see vercel.json) and is handled in server.js. */
import { handleApi } from '../server.js';

export default function handler(req, res) {
  return handleApi(req, res);
}
