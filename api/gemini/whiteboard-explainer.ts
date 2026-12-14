import {
  handleWhiteboardExplainer,
  type ApiLikeRequest,
  type ApiLikeResponse,
} from '../../server/gemini-handlers';

export default async function handler(req: ApiLikeRequest, res: ApiLikeResponse) {
  await handleWhiteboardExplainer(req, res);
}
