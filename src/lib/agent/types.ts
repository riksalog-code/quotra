import type { SupabaseClient } from '@supabase/supabase-js';
import type { z } from 'zod';

export type TenantStatus = 'pilot' | 'active' | 'paused' | 'cancelled';

export type ToolRiskLevel =
  | 'read'
  | 'draft'
  | 'approval_request'
  | 'external_send';

export interface TenantConfig {
  id: string;
  name: string;
  status: TenantStatus;
  currency: string;
  default_tax_rate: number;
  approval_amount_threshold: number;
  max_auto_discount_pct: number;
  quote_validity_days: number;
  monthly_token_quota: number;
  monthly_tokens_used: number;
  system_prompt_override: string | null;
}

export interface AgentContext {
  supabase: SupabaseClient;
  tenant: TenantConfig;
  conversationId: string | null;
  runId: string;
  customerPhone: string | null;
  customerName: string | null;
  allowedTools?: string[];
  defaultApproverPhone?: string | null;
}

export interface ToolResult {
  ok: boolean;
  data?: Record<string, unknown>;
  error?: string;
}

export interface ToolJsonSchema {
  type: 'object';
  properties: Record<string, unknown>;
  required?: string[];
  additionalProperties?: boolean;
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: ToolJsonSchema;
}

export interface AgentTool<TInput = unknown> {
  name: string;
  description: string;
  riskLevel: ToolRiskLevel;
  inputSchema: z.ZodType<TInput>;
  parametersJsonSchema: ToolJsonSchema;
  execute: (input: TInput, ctx: AgentContext) => Promise<ToolResult>;
}

export interface RegisteredTool {
  name: string;
  description: string;
  riskLevel: ToolRiskLevel;
  parametersJsonSchema: ToolJsonSchema;
  parseAndValidate: (
    raw: unknown
  ) => { success: true; data: unknown } | { success: false; error: string };
  executeValidated: (data: unknown, ctx: AgentContext) => Promise<ToolResult>;
}

export type PolicyDecision =
  | { decision: 'allow' }
  | { decision: 'deny'; reason: string }
  | { decision: 'require_approval'; reason: string };

export interface LlmToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
  thoughtSignature?: string;
}

export interface LlmMessage {
  role: 'user' | 'assistant' | 'tool';
  content: string;
  toolCallId?: string;
  toolName?: string;
  toolCalls?: LlmToolCall[];
  rawParts?: unknown[];
}

export interface LlmResponse {
  text: string | null;
  toolCalls: LlmToolCall[];
  rawParts?: unknown[];
  usage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
  modelName: string;
}

export interface LlmAdapter {
  generate: (params: {
    systemPrompt: string;
    messages: LlmMessage[];
    tools: ToolDefinition[];
  }) => Promise<LlmResponse>;
}

export type AgentTriggerType =
  | 'whatsapp_inbound'
  | 'approval_resume'
  | 'cron_followup'
  | 'manual_web'
  | 'api';

export interface RunAgentInput {
  supabase: SupabaseClient;
  llm: LlmAdapter;
  tenant: TenantConfig;
  triggerType: AgentTriggerType;
  conversationId: string | null;
  history: LlmMessage[];
  userMessage: string;
  customerPhone?: string | null;
  customerName?: string | null;
  defaultApproverPhone?: string | null;
  allowedTools?: string[];
  maxIterations?: number;
  onTokensConsumed?: (tenantId: string, tokens: number) => Promise<void>;
}

export interface RunAgentOutput {
  runId: string;
  status: 'completed' | 'awaiting_approval' | 'failed' | 'quota_exceeded';
  reply: string;
  iterations: number;
  totalTokens: number;
  approvalTriggered: boolean;
}
