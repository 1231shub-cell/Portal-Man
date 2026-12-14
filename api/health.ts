interface ReqLike {
  method?: string;
}

interface ResLike {
  status: (code: number) => ResLike;
  json: (payload: unknown) => unknown;
}

export default function handler(_req: ReqLike, res: ResLike) {
  res.status(200).json({
    ok: true,
    runtime: 'vercel-node',
    hasGeminiKey: Boolean(process.env.GEMINI_API_KEY),
  });
}
