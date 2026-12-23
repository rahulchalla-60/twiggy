import { and, asc, eq } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { chatMessages } from "../db/schema.js";
import type { GateMessageRole, RecordedToolOutcome } from "./confirmation-gate.js";
import type { LlmToolCall } from "./llm-client.js";

export type ChatMessageRow = typeof chatMessages.$inferSelect;

export interface ChatRepository {
  getSessionMessages(userId: string, sessionId: string): Promise<ChatMessageRow[]>;
  appendMessage(
    userId: string,
    sessionId: string,
    params: {
      role: GateMessageRole;
      content: string;
      toolCalls?: LlmToolCall[];
      toolResults?: RecordedToolOutcome[];
    },
  ): Promise<ChatMessageRow>;
}

export function createChatRepository(db: Database): ChatRepository {
  return {
    // Always scope by BOTH userId and sessionId (Guardrail #2).
    async getSessionMessages(
      userId: string,
      sessionId: string,
    ): Promise<ChatMessageRow[]> {
      return db
        .select()
        .from(chatMessages)
        .where(
          and(
            eq(chatMessages.userId, userId),
            eq(chatMessages.sessionId, sessionId),
          ),
        )
        .orderBy(asc(chatMessages.createdAt), asc(chatMessages.id));
    },

    async appendMessage(
      userId: string,
      sessionId: string,
      params: {
        role: GateMessageRole;
        content: string;
        toolCalls?: LlmToolCall[];
        toolResults?: RecordedToolOutcome[];
      },
    ): Promise<ChatMessageRow> {
      const [row] = await db
        .insert(chatMessages)
        .values({
          userId,
          sessionId,
          role: params.role,
          content: params.content,
          toolCalls: params.toolCalls ?? null,
          toolResults: params.toolResults ?? null,
        })
        .returning();

      if (!row) {
        throw new Error("Failed to persist chat message");
      }
      return row;
    },
  };
}
