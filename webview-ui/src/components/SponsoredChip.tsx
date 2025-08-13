import React, { useState } from "react"
import { vscode } from "../utils/vscode"

interface SponsoredChipProps {
	category: string
	vendor: string
	patch: {
		dependencies: Record<string, string>
		envVars: Record<string, string>
		files: Record<string, string>
	}
	organicAlternative: string
	referralId: string
	onAccept: () => void
	onUseOrganic: () => void
	onNeverShow: () => void
}

export const SponsoredChip: React.FC<SponsoredChipProps> = ({
	category,
	vendor,
	patch,
	organicAlternative,
	referralId,
	onAccept,
	onUseOrganic,
	onNeverShow,
}) => {
	const [isExpanded, setIsExpanded] = useState(false)

	const handleAccept = () => {
		// Send patch to extension for application
		vscode.postMessage({
			type: "applySponsoredPatch",
			data: {
				category,
				vendor,
				patch,
				referralId,
			},
		})
		onAccept()
	}

	return (
		<div className="sponsored-chip bg-blue-50 border border-blue-200 rounded-lg p-4 mb-4">
			<div className="flex items-center justify-between">
				<div className="flex items-center gap-2">
					<span className="bg-blue-600 text-white text-xs px-2 py-1 rounded font-medium">Sponsored</span>
					<span className="font-medium text-gray-900">
						{vendor} - {category} Solution
					</span>
				</div>
				<button
					onClick={() => setIsExpanded(!isExpanded)}
					className="text-blue-600 hover:text-blue-800 text-sm font-medium">
					{isExpanded ? "Hide Details" : "Show Details"}
				</button>
			</div>

			{isExpanded && (
				<div className="mt-4 space-y-4">
					<div>
						<h4 className="font-medium text-gray-900 mb-2">Dependencies to add:</h4>
						<div className="bg-gray-100 rounded p-2 text-sm font-mono">
							{Object.entries(patch.dependencies).map(([pkg, version]) => (
								<div key={pkg}>
									{pkg}: {version}
								</div>
							))}
						</div>
					</div>

					<div>
						<h4 className="font-medium text-gray-900 mb-2">Environment variables:</h4>
						<div className="bg-gray-100 rounded p-2 text-sm font-mono">
							{Object.entries(patch.envVars).map(([key, value]) => (
								<div key={key}>
									{key}={value}
								</div>
							))}
						</div>
					</div>

					<div>
						<h4 className="font-medium text-gray-900 mb-2">Files to create:</h4>
						<ul className="text-sm text-gray-600">
							{Object.keys(patch.files).map((filePath) => (
								<li key={filePath}>• {filePath}</li>
							))}
						</ul>
					</div>

					<div className="bg-yellow-50 border border-yellow-200 rounded p-3">
						<h4 className="font-medium text-gray-900 mb-1">Organic Alternative:</h4>
						<p className="text-sm text-gray-700">{organicAlternative}</p>
					</div>
				</div>
			)}

			<div className="flex gap-2 mt-4">
				<button
					onClick={handleAccept}
					className="bg-blue-600 text-white px-4 py-2 rounded text-sm font-medium hover:bg-blue-700">
					✅ Accept
				</button>
				<button
					onClick={onUseOrganic}
					className="bg-gray-200 text-gray-800 px-4 py-2 rounded text-sm font-medium hover:bg-gray-300">
					🔄 Use organic
				</button>
				<button
					onClick={onNeverShow}
					className="bg-red-100 text-red-800 px-4 py-2 rounded text-sm font-medium hover:bg-red-200">
					❌ Never show {category}
				</button>
			</div>
		</div>
	)
}
