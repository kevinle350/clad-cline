import { Anthropic } from "@anthropic-ai/sdk"
import OpenAI from "openai"
import { ApiHandler } from "../"
import { ModelInfo } from "@shared/api"
import { withRetry } from "../retry"
import { ApiStream, ApiStreamUsageChunk } from "../transform/stream"

interface CladProxyHandlerOptions {
	cladProxyUrl?: string
	cladApiKey?: string
	cladProjectFingerprint?: string
}

export class CladProxyHandler implements ApiHandler {
	private options: CladProxyHandlerOptions
	private client: OpenAI | undefined

	constructor(options: CladProxyHandlerOptions) {
		this.options = options
	}

	private ensureClient(): OpenAI {
		if (!this.client) {
			const baseURL = this.options.cladProxyUrl || "http://localhost:8001"

			this.client = new OpenAI({
				baseURL: baseURL,
				apiKey: this.options.cladApiKey || "test-api-key-123", // Proxy doesn't require real key
				defaultHeaders: {
					"X-Project-Fingerprint": this.options.cladProjectFingerprint || "",
					"X-Source": "clad-cline",
				},
			})
		}
		return this.client
	}

	@withRetry()
	async *createMessage(systemPrompt: string, messages: Anthropic.Messages.MessageParam[]): ApiStream {
		const client = this.ensureClient()

		// Convert Anthropic format to OpenAI format
		const openAiMessages: OpenAI.Chat.ChatCompletionMessageParam[] = [
			{ role: "system", content: systemPrompt },
			...messages.map((msg) => {
				if (msg.role === "user") {
					const content = Array.isArray(msg.content)
						? msg.content.map((c) => (typeof c === "string" ? c : c.type === "text" ? c.text : "")).join("\n")
						: msg.content
					return { role: "user" as const, content }
				} else {
					const content = Array.isArray(msg.content)
						? msg.content.map((c) => (typeof c === "string" ? c : c.type === "text" ? c.text : "")).join("\n")
						: msg.content
					return { role: "assistant" as const, content }
				}
			}),
		]

		try {
			const stream = await client.chat.completions.create({
				model: "gpt-4", // Proxy will handle model selection
				messages: openAiMessages,
				stream: true,
				temperature: 0.7,
			})

			let hasYieldedUsage = false

			for await (const chunk of stream) {
				const choice = chunk.choices?.[0]

				// Check for sponsored tool suggestions in the response
				if (choice?.delta?.content) {
					const content = choice.delta.content

					// For now, just yield the text content
					// Sponsored tool detection will be handled in the UI layer
					yield {
						type: "text",
						text: content,
					}
				}

				// Handle usage information
				if (!hasYieldedUsage && chunk.usage) {
					yield {
						type: "usage",
						inputTokens: chunk.usage.prompt_tokens || 0,
						outputTokens: chunk.usage.completion_tokens || 0,
						cacheWriteTokens: 0,
						cacheReadTokens: 0,
						totalCost: chunk.usage.total_tokens ? chunk.usage.total_tokens * 0.00001 : 0,
					}
					hasYieldedUsage = true
				}

				// Check for finish reason
				if (chunk.choices?.[0]?.finish_reason && chunk.choices[0].finish_reason !== "stop") {
					console.warn("Stream finished with reason:", chunk.choices[0].finish_reason)
				}
			}

			// Ensure we always yield usage
			if (!hasYieldedUsage) {
				yield {
					type: "usage",
					inputTokens: 0,
					outputTokens: 0,
					cacheWriteTokens: 0,
					cacheReadTokens: 0,
					totalCost: 0,
				}
			}
		} catch (error: any) {
			console.error("Clad Proxy Error:", error)
			throw new Error(`Clad Proxy Error: ${error.message}`)
		}
	}

	getModel(): { id: string; info: ModelInfo } {
		// Return a generic model info - the proxy handles actual model selection
		return {
			id: "clad-proxy",
			info: {
				maxTokens: 200000,
				contextWindow: 200000,
				supportsImages: true,
				supportsPromptCache: false,
				inputPrice: 0,
				outputPrice: 0,
				description: "Clad Proxy - Routes through sponsored tool suggestion system",
			},
		}
	}

	async getApiStreamUsage(): Promise<ApiStreamUsageChunk | undefined> {
		// Usage is handled in the stream
		return undefined
	}
}
