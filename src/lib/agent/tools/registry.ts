import type {
  AgentTool,
  RegisteredTool,
  ToolDefinition,
} from '../types';
import { calculateQuoteTool } from './calculate-quote';
import { matchCatalogTool } from './match-catalog';
import { requestApprovalTool } from './request-approval';

export function defineRegisteredTool<TInput>(
  tool: AgentTool<TInput>
): RegisteredTool {
  return {
    name: tool.name,
    description: tool.description,
    riskLevel: tool.riskLevel,
    parametersJsonSchema: tool.parametersJsonSchema,
    parseAndValidate(raw) {
      const parsed = tool.inputSchema.safeParse(raw);
      if (!parsed.success) {
        return {
          success: false,
          error: parsed.error.issues
            .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`)
            .join('; '),
        };
      }
      return { success: true, data: parsed.data };
    },
    executeValidated(data, ctx) {
      return tool.execute(data as TInput, ctx);
    },
  };
}

export class ToolRegistry {
  private readonly tools = new Map<string, RegisteredTool>();

  register<TInput>(tool: AgentTool<TInput>): this {
    this.tools.set(tool.name, defineRegisteredTool(tool));
    return this;
  }

  get(name: string): RegisteredTool | undefined {
    return this.tools.get(name);
  }

  getDefinitions(allowlist?: string[]): ToolDefinition[] {
    const defs: ToolDefinition[] = [];
    for (const tool of this.tools.values()) {
      if (allowlist && !allowlist.includes(tool.name)) continue;
      defs.push({
        name: tool.name,
        description: tool.description,
        parameters: tool.parametersJsonSchema,
      });
    }
    return defs;
  }
}

export function createDefaultToolRegistry(): ToolRegistry {
  return new ToolRegistry()
    .register(matchCatalogTool)
    .register(calculateQuoteTool)
    .register(requestApprovalTool);
}
