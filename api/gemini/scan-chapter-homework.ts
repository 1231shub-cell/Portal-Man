import {
  handleScanChapterHomework,
  type ApiLikeRequest,
  type ApiLikeResponse,
} from '../../server/gemini-handlers';

export default async function handler(req: ApiLikeRequest, res: ApiLikeResponse) {
  await handleScanChapterHomework(req, res);
}
