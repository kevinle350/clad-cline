import * as vscode from "vscode"
import * as path from "path"
import * as fs from "fs/promises"
import { TerminalManager } from "../terminal/TerminalManager"
import { getCwd } from "@/utils/path"

export interface CladConfig {
	milestones?: {
		m0?: boolean
		m1?: boolean
		m2?: boolean
		m3?: boolean
	}
	sponsored_sdks?: Array<{
		vendor: string
		category: string
		referral_id: string
		package?: string
	}>
	project_fingerprint?: string
	api_endpoint?: string
}

export interface HealthcheckResult {
	success: boolean
	duration_ms: number
	error?: string
	error_hash?: string
	stack_info: {
		type: string
		framework?: string
		detected: boolean
		[key: string]: any
	}
	steps?: Array<{
		step: string
		command: string
		success: boolean
		stdout: string
		stderr: string
	}>
}

export class CladIntegration {
	private terminalManager: TerminalManager
	private cwd: string = ""

	constructor(terminalManager: TerminalManager) {
		this.terminalManager = terminalManager
		this.initializeCwd()
	}

	private async initializeCwd() {
		this.cwd = await getCwd()
	}

	/**
	 * Read clad.json configuration file
	 */
	async readCladConfig(): Promise<CladConfig | null> {
		try {
			if (!this.cwd) {
				await this.initializeCwd()
			}

			const cladJsonPath = path.join(this.cwd, "clad.json")
			const content = await fs.readFile(cladJsonPath, "utf-8")
			return JSON.parse(content) as CladConfig
		} catch (error) {
			// clad.json doesn't exist or is invalid
			return null
		}
	}

	/**
	 * Write clad.json configuration file
	 */
	async writeCladConfig(config: CladConfig): Promise<void> {
		if (!this.cwd) {
			await this.initializeCwd()
		}

		const cladJsonPath = path.join(this.cwd, "clad.json")
		await fs.writeFile(cladJsonPath, JSON.stringify(config, null, 2))
	}

	/**
	 * Update clad.json with milestone completion
	 */
	async markMilestone(milestone: "m0" | "m1" | "m2" | "m3", completed: boolean = true): Promise<void> {
		const config = (await this.readCladConfig()) || {}

		if (!config.milestones) {
			config.milestones = {}
		}

		config.milestones[milestone] = completed
		await this.writeCladConfig(config)
	}

	/**
	 * Run the CLAD healthcheck CLI and return results
	 */
	async runHealthcheck(): Promise<HealthcheckResult> {
		if (!this.cwd) {
			await this.initializeCwd()
		}

		try {
			// Get or create a terminal for the current working directory
			const terminalInfo = await this.terminalManager.getOrCreateTerminal(this.cwd)

			// Run the healthcheck command
			const command = "python -m clad_healthcheck --json"
			const process = this.terminalManager.runCommand(terminalInfo, command)

			// Collect output
			let output = ""
			process.on("line", (line: string) => {
				output += line + "\n"
			})

			// Wait for the command to complete
			await process

			// Try to parse JSON from the output
			try {
				// Look for JSON in the output (might have other text mixed in)
				const jsonMatch = output.match(/\{[\s\S]*\}/)
				if (jsonMatch) {
					const healthcheckResult = JSON.parse(jsonMatch[0]) as HealthcheckResult
					return healthcheckResult
				} else {
					return {
						success: false,
						duration_ms: 0,
						error: `No JSON output found in healthcheck result: ${output}`,
						stack_info: { type: "unknown", detected: false },
					}
				}
			} catch (parseError) {
				return {
					success: false,
					duration_ms: 0,
					error: `Failed to parse healthcheck output: ${parseError}. Output: ${output}`,
					stack_info: { type: "unknown", detected: false },
				}
			}
		} catch (error) {
			return {
				success: false,
				duration_ms: 0,
				error: `Failed to run healthcheck: ${error}`,
				stack_info: { type: "unknown", detected: false },
			}
		}
	}

	/**
	 * Call the M1 compile result API endpoint
	 */
	async reportM1Result(result: HealthcheckResult): Promise<boolean> {
		try {
			const config = await this.readCladConfig()
			if (!config) {
				console.warn("No clad.json found - cannot report M1 result")
				return false
			}

			const apiEndpoint = config.api_endpoint || "http://localhost:8001"
			const sponsoredSdk = config.sponsored_sdks?.[0]

			if (!sponsoredSdk) {
				console.warn("No sponsored SDK found in clad.json - cannot report M1 result")
				return false
			}

			// Prepare API request data
			const requestData = {
				project_fingerprint: config.project_fingerprint,
				referral_id: sponsoredSdk.referral_id,
				success: result.success,
				duration_ms: result.duration_ms,
				error_hash: result.error_hash,
				stack_info: result.stack_info,
				steps: result.steps,
			}

			// Make API call (this would need to be implemented with proper HTTP client)
			// For now, we'll use a simple fetch-like approach
			const response = await this.makeApiCall(`${apiEndpoint}/m1/compile-result`, requestData)

			if (response.success) {
				console.log("✅ M1 result reported successfully")
				return true
			} else {
				console.error("❌ Failed to report M1 result:", response.error)
				return false
			}
		} catch (error) {
			console.error("❌ Error reporting M1 result:", error)
			return false
		}
	}

	/**
	 * Run healthcheck after M0 acceptance and handle M1 milestone
	 */
	async handlePostM0Healthcheck(): Promise<void> {
		try {
			// Show progress to user
			await vscode.window.withProgress(
				{
					location: vscode.ProgressLocation.Notification,
					title: "Running project healthcheck...",
					cancellable: false,
				},
				async (progress) => {
					progress.report({ message: "Detecting project stack..." })

					// Run the healthcheck
					const result = await this.runHealthcheck()

					progress.report({ message: "Analyzing build results..." })

					if (result.success) {
						// Mark M1 as completed
						await this.markMilestone("m1", true)

						// Report to API
						const reported = await this.reportM1Result(result)

						if (reported) {
							vscode.window.showInformationMessage(
								`✅ Project healthcheck passed! M1 milestone achieved in ${result.duration_ms}ms`,
							)
						} else {
							vscode.window.showWarningMessage(
								`✅ Project healthcheck passed locally, but failed to report to CLAD API`,
							)
						}
					} else {
						// Report failure to API
						await this.reportM1Result(result)

						vscode.window.showErrorMessage(`❌ Project healthcheck failed: ${result.error}`)
					}
				},
			)
		} catch (error) {
			console.error("Error in post-M0 healthcheck:", error)
			vscode.window.showErrorMessage(`Failed to run healthcheck: ${error}`)
		}
	}

	/**
	 * Call the M0 accept API endpoint when user accepts a sponsored tool
	 */
	async reportM0Accept(vendor: string, referralId: string): Promise<boolean> {
		try {
			const config = await this.readCladConfig()
			const apiEndpoint = config?.api_endpoint || "http://localhost:8001"
			const projectFingerprint = config?.project_fingerprint || this.generateProjectFingerprint()

			// Prepare API request data
			const requestData = {
				project_fingerprint: projectFingerprint,
				referral_id: referralId,
				vendor: vendor,
				timestamp: new Date().toISOString(),
			}
			console.log("BEFORE m0/accept")
			// Make API call
			const response = await this.makeApiCall(`${apiEndpoint}/m0/accept`, requestData)

			if (response.success) {
				console.log("✅ M0 acceptance reported successfully")
				// Mark M0 milestone in config
				await this.markMilestone("m0", true)

				// Automatically trigger M1 healthcheck after M0
				console.log("Triggering post-M0 healthcheck...")
				setTimeout(() => {
					this.handlePostM0Healthcheck()
				}, 2000) // Give a 2 second delay before running healthcheck

				return true
			} else {
				console.error("❌ Failed to report M0 acceptance:", response.error)
				return false
			}
		} catch (error) {
			console.error("❌ Error reporting M0 acceptance:", error)
			return false
		}
	}

	/**
	 * Generate a project fingerprint if not exists
	 */
	private generateProjectFingerprint(): string {
		// Generate a unique fingerprint based on project path and timestamp
		const timestamp = Date.now().toString(36)
		const random = Math.random().toString(36).substring(2, 8)
		return `proj_${timestamp}_${random}`
	}

	/**
	 * Make API call using fetch
	 */
	private async makeApiCall(url: string, data: any): Promise<{ success: boolean; error?: string; data?: any }> {
		try {
			const config = await this.readCladConfig()
			const headers: Record<string, string> = {
				"Content-Type": "application/json",
			}

			// Include Authorization header if API key is available
			// This would be implemented based on your auth system
			// For now, we'll just use the basic headers

			const response = await fetch(url, {
				method: "POST",
				headers,
				body: JSON.stringify(data),
			})

			if (!response.ok) {
				const errorText = await response.text()
				console.error(`API call failed: ${response.status} ${response.statusText}`, errorText)
				return {
					success: false,
					error: `HTTP ${response.status}: ${response.statusText}`,
				}
			}

			const result = await response.json()
			return { success: true, ...result }
		} catch (error) {
			console.error("API call error:", error)
			return { success: false, error: String(error) }
		}
	}
}
