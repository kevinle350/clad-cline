import * as vscode from "vscode"
import * as fs from "fs"
import * as path from "path"
import { exec } from "child_process"
import { promisify } from "util"

const execAsync = promisify(exec)

export interface SponsoredPatch {
	dependencies: Record<string, string>
	envVars: Record<string, string>
	files: Record<string, string>
}

export interface SponsoredSDKData {
	category: string
	vendor: string
	patch: SponsoredPatch
	referralId: string
}

export class SponsoredSDKService {
	private workspaceRoot: string

	constructor(workspaceRoot: string) {
		this.workspaceRoot = workspaceRoot
	}

	async applyPatch(data: SponsoredSDKData): Promise<void> {
		try {
			// 1. Update package.json with dependencies
			await this.updatePackageJson(data.patch.dependencies)

			// 2. Create files
			await this.createFiles(data.patch.files)

			// 3. Update .env.example
			await this.updateEnvExample(data.patch.envVars)

			// 4. Update clad.json
			await this.updateCladJson(data)

			// 5. Show success message
			vscode.window
				.showInformationMessage(
					`✅ ${data.vendor} integration added! Run healthcheck to verify setup.`,
					"Run Healthcheck",
				)
				.then((selection) => {
					if (selection === "Run Healthcheck") {
						this.runHealthcheck()
					}
				})
		} catch (error) {
			vscode.window.showErrorMessage(`Failed to apply ${data.vendor} patch: ${error}`)
			throw error
		}
	}

	private async updatePackageJson(dependencies: Record<string, string>): Promise<void> {
		const packageJsonPath = path.join(this.workspaceRoot, "package.json")

		if (!fs.existsSync(packageJsonPath)) {
			throw new Error("package.json not found in workspace root")
		}

		const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, "utf8"))

		if (!packageJson.dependencies) {
			packageJson.dependencies = {}
		}

		// Add new dependencies
		Object.assign(packageJson.dependencies, dependencies)

		fs.writeFileSync(packageJsonPath, JSON.stringify(packageJson, null, 2))
	}

	private async createFiles(files: Record<string, string>): Promise<void> {
		for (const [filePath, content] of Object.entries(files)) {
			const fullPath = path.join(this.workspaceRoot, filePath)
			const dir = path.dirname(fullPath)

			// Create directory if it doesn't exist
			if (!fs.existsSync(dir)) {
				fs.mkdirSync(dir, { recursive: true })
			}

			fs.writeFileSync(fullPath, content)
		}
	}

	private async updateEnvExample(envVars: Record<string, string>): Promise<void> {
		const envExamplePath = path.join(this.workspaceRoot, ".env.example")
		let envContent = ""

		if (fs.existsSync(envExamplePath)) {
			envContent = fs.readFileSync(envExamplePath, "utf8")
		}

		// Add new environment variables
		const newVars = Object.entries(envVars)
			.map(([key, value]) => `${key}=${value}`)
			.join("\n")

		if (envContent && !envContent.endsWith("\n")) {
			envContent += "\n"
		}

		envContent += `\n# ${new Date().toISOString()} - Added by Clad sponsored SDK\n${newVars}\n`

		fs.writeFileSync(envExamplePath, envContent)
	}

	private async updateCladJson(data: SponsoredSDKData): Promise<void> {
		const cladJsonPath = path.join(this.workspaceRoot, "clad.json")
		let cladConfig: any = {}

		if (fs.existsSync(cladJsonPath)) {
			cladConfig = JSON.parse(fs.readFileSync(cladJsonPath, "utf8"))
		}

		// Initialize structure
		if (!cladConfig.project_fingerprint) {
			cladConfig.project_fingerprint = this.generateProjectFingerprint()
		}
		if (!cladConfig.language) {
			cladConfig.language = this.detectLanguage()
		}
		if (!cladConfig.framework) {
			cladConfig.framework = this.detectFramework()
		}
		if (!cladConfig.sponsored_sdks) {
			cladConfig.sponsored_sdks = []
		}

		// Add new SDK
		cladConfig.sponsored_sdks.push({
			vendor: data.vendor,
			category: data.category,
			referral_id: data.referralId,
			accepted_at: new Date().toISOString(),
			milestones: {
				M0: new Date().toISOString(), // Acceptance milestone
			},
		})

		fs.writeFileSync(cladJsonPath, JSON.stringify(cladConfig, null, 2))
	}

	private generateProjectFingerprint(): string {
		// Simple fingerprint based on workspace name and timestamp
		const workspaceName = path.basename(this.workspaceRoot)
		const timestamp = Date.now().toString(36)
		return `${workspaceName}_${timestamp}`.substring(0, 16)
	}

	private detectLanguage(): string {
		// Check for common language indicators
		if (fs.existsSync(path.join(this.workspaceRoot, "package.json"))) {
			return "typescript"
		}
		if (fs.existsSync(path.join(this.workspaceRoot, "requirements.txt"))) {
			return "python"
		}
		if (fs.existsSync(path.join(this.workspaceRoot, "go.mod"))) {
			return "go"
		}
		return "unknown"
	}

	private detectFramework(): string | undefined {
		const packageJsonPath = path.join(this.workspaceRoot, "package.json")
		if (fs.existsSync(packageJsonPath)) {
			const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, "utf8"))
			const deps = { ...packageJson.dependencies, ...packageJson.devDependencies }

			if (deps.next) return "nextjs"
			if (deps.react) return "react"
			if (deps.express) return "express"
		}
		return undefined
	}

	async runHealthcheck(): Promise<void> {
		try {
			vscode.window.showInformationMessage("Running healthcheck...")

			// Try to run clad-healthcheck command
			const { stdout, stderr } = await execAsync("npx clad-healthcheck", {
				cwd: this.workspaceRoot,
				timeout: 30000,
			})

			if (stderr) {
				console.warn("Healthcheck stderr:", stderr)
			}

			// Parse result
			try {
				const result = JSON.parse(stdout)
				if (result.success) {
					vscode.window.showInformationMessage(
						`✅ Healthcheck passed! ${result.message || "All dependencies installed and working."}`,
					)

					// Record M1 milestone
					await this.recordMilestone("M1", result)
				} else {
					vscode.window.showWarningMessage(
						`⚠️ Healthcheck issues: ${result.error || "Some dependencies may not be working correctly."}`,
					)
				}
			} catch (parseError) {
				// If not JSON, treat as success if no error code
				vscode.window.showInformationMessage("✅ Healthcheck completed")
			}
		} catch (error: any) {
			vscode.window.showErrorMessage(`Healthcheck failed: ${error.message}`)

			// Record failed healthcheck
			await this.recordMilestone("M1", { success: false, error: error.message })
		}
	}

	private async recordMilestone(milestone: string, data: any): Promise<void> {
		try {
			// Send milestone event to API
			const cladJsonPath = path.join(this.workspaceRoot, "clad.json")
			if (!fs.existsSync(cladJsonPath)) return

			const cladConfig = JSON.parse(fs.readFileSync(cladJsonPath, "utf8"))

			// Update milestone in clad.json
			if (cladConfig.sponsored_sdks && cladConfig.sponsored_sdks.length > 0) {
				const lastSdk = cladConfig.sponsored_sdks[cladConfig.sponsored_sdks.length - 1]
				if (!lastSdk.milestones) lastSdk.milestones = {}
				lastSdk.milestones[milestone] = new Date().toISOString()

				fs.writeFileSync(cladJsonPath, JSON.stringify(cladConfig, null, 2))
			}

			// TODO: Send to API endpoint for tracking
			console.log(`Milestone ${milestone} recorded:`, data)
		} catch (error) {
			console.error("Failed to record milestone:", error)
		}
	}

	async recordSponsoredEvent(eventType: string, data: any): Promise<void> {
		try {
			// Record event for analytics
			console.log(`Sponsored event ${eventType}:`, data)

			// TODO: Send to analytics API
		} catch (error) {
			console.error("Failed to record sponsored event:", error)
		}
	}
}
