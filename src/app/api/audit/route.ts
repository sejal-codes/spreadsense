import { NextRequest, NextResponse } from 'next/server';
import { StrategyKPIs } from '@/lib/simulator';

interface CacheEntry {
  key: string;
  response: AuditResponse;
  timestamp: number;
}

interface AuditRequest {
  action: 'translate' | 'audit';
  prompt?: string;
  kpis?: StrategyKPIs;
}

interface AuditResponse {
  result: string;
  reasoning?: string;
  usage: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
  cached: boolean;
}

const MAX_CACHE_SIZE = 50;
const cache: CacheEntry[] = [];

function getCacheKey(request: AuditRequest): string {
  return JSON.stringify(request);
}

function getCachedResponse(key: string): AuditResponse | null {
  const index = cache.findIndex((entry) => entry.key === key);
  if (index === -1) return null;
  const entry = cache[index];
  cache.splice(index, 1);
  cache.unshift(entry);
  return entry.response;
}

function setCachedResponse(key: string, response: AuditResponse): void {
  cache.unshift({ key, response, timestamp: Date.now() });
  if (cache.length > MAX_CACHE_SIZE) {
    cache.pop();
  }
}

function buildKpiSummary(kpis: StrategyKPIs): string {
  const strategies = ['naive', 'avellanedaStoikov', 'ofiAdaptive'] as const;
  return strategies
    .map((s) => {
      const k = kpis[s];
      return `${s}: PnL=${k.meanPnL.toFixed(2)}, Sharpe=${k.sharpe.toFixed(2)}, MaxDD=${k.maxDrawdown.toFixed(2)}, AdvSelLoss%=${k.adverseSelectionLossPct.toFixed(1)}, Ruin%=${(k.ruinProb * 100).toFixed(1)}`;
    })
    .join('; ');
}

function buildTranslatePrompt(prompt: string): string {
  return `Convert this market shock description into simulation parameters (JSON only, no prose):
"${prompt}"

Parameters: episodes (int), steps (int), informedProb (0-1), jumpVol (0-1), riskAversion (0-10), baseSpread (0-0.1), seed (int).

Example: {"episodes":500,"steps":1000,"informedProb":0.3,"jumpVol":0.03,"riskAversion":1.5,"baseSpread":0.01,"seed":12345}`;
}

function buildAuditPrompt(kpiSummary: string): string {
  return `Audit these market-making KPIs. Return exactly 3 bullet points diagnosing microstructure risks.
KPIs: ${kpiSummary}

Format:
• [Risk 1]
• [Risk 2]
• [Risk 3]`;
}

async function callNimApi(messages: { role: string; content: string }[]): Promise<{ content: string; usage: any }> {
  const apiKey = process.env.NVIDIA_API_KEY;
  if (!apiKey) {
    throw new Error('NVIDIA_API_KEY not configured');
  }

  const response = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: 'nvidia/nemotron-3-ultra-550b-a55b',
      messages,
      max_tokens: 1200,
      temperature: 0.2,
      top_p: 0.9,
      reasoning_effort: 'medium',
      chat_template_kwargs: {
        enable_thinking: true,
        medium_effort: true,
        force_nonempty_content: true,
      },
    }),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`NIM API error: ${response.status} ${error}`);
  }

  const data = await response.json();
  return {
    content: data.choices[0]?.message?.content || '',
    usage: data.usage || { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
  };
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const body: AuditRequest = await request.json();
    const cacheKey = getCacheKey(body);
    const cached = getCachedResponse(cacheKey);
    if (cached) {
      return NextResponse.json({ ...cached, cached: true });
    }

    let messages: { role: string; content: string }[];
    if (body.action === 'translate' && body.prompt) {
      messages = [{ role: 'user', content: buildTranslatePrompt(body.prompt) }];
    } else if (body.action === 'audit' && body.kpis) {
      messages = [{ role: 'user', content: buildAuditPrompt(buildKpiSummary(body.kpis)) }];
    } else {
      return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
    }

    const { content, usage } = await callNimApi(messages);

    const response: AuditResponse = {
      result: content,
      usage: {
        prompt_tokens: usage.prompt_tokens || 0,
        completion_tokens: usage.completion_tokens || 0,
        total_tokens: usage.total_tokens || 0,
      },
      cached: false,
    };

    setCachedResponse(cacheKey, response);
    return NextResponse.json(response);
  } catch (error) {
    console.error('Audit API error:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Internal server error' },
      { status: 500 }
    );
  }
}