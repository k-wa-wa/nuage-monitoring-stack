import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from '@formatjs/icu-messageformat-parser'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const frontendDir = path.resolve(__dirname, '..')
const localesDir = path.join(frontendDir, 'src/i18n/locales')
const typesI18nPath = path.join(frontendDir, 'src/types/i18n.ts')
const formatjsBin = path.join(frontendDir, 'node_modules/.bin/formatjs')

function readSupportedLocaleCodes() {
	const src = fs.readFileSync(typesI18nPath, 'utf8')
	const match = src.match(/SUPPORTED_LOCALES\s*=\s*\[([\s\S]*?)\]\s*as const/)
	if (!match) {
		throw new Error('Could not locate SUPPORTED_LOCALES in src/types/i18n.ts')
	}
	const codes = []
	const codeRe = /code:\s*'([^']+)'/g
	let m
	while ((m = codeRe.exec(match[1])) !== null) {
		codes.push(m[1])
	}
	if (codes.length === 0) {
		throw new Error('No locale codes found in SUPPORTED_LOCALES')
	}
	return codes
}

function validateIcuMessages(label, catalog) {
	for (const [id, msg] of Object.entries(catalog)) {
		if (typeof msg !== 'string' || msg.trim() === '') {
			throw new Error(`[${label}] Empty or non-string message for key "${id}"`)
		}
		try {
			parse(msg)
		} catch (err) {
			const detail = err instanceof Error ? err.message : String(err)
			throw new Error(`[${label}] Invalid ICU syntax for key "${id}": ${detail}`)
		}
	}
}

export function verifyTranslations({
	catalogFiles = fs
		.readdirSync(localesDir)
		.filter((name) => name.endsWith('.json'))
		.sort()
		.map((name) => path.join(localesDir, name)),
	supportedLocales = readSupportedLocaleCodes()
} = {}) {
	for (const code of supportedLocales) {
		if (code === 'ja') continue
		const expectedPath = path.join(localesDir, `${code}.json`)
		if (!catalogFiles.some((f) => path.resolve(f) === path.resolve(expectedPath))) {
			throw new Error(`Missing translation catalog for supported locale "${code}": ${expectedPath}`)
		}
	}

	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nuage-i18n-'))
	try {
		const extractedPath = path.join(tmpDir, 'extracted.json')
		const jaSourcePath = path.join(tmpDir, 'ja.json')

		execFileSync(
			formatjsBin,
			['extract', 'src/**/*.{ts,tsx}', '--throws', '--out-file', extractedPath],
			{ cwd: frontendDir, stdio: 'pipe' }
		)

		const extracted = JSON.parse(fs.readFileSync(extractedPath, 'utf8'))
		const jaCatalog = {}
		for (const id of Object.keys(extracted).sort()) {
			const entry = extracted[id]
			if (!entry || typeof entry.defaultMessage !== 'string') {
				throw new Error(`Extracted message "${id}" is missing defaultMessage`)
			}
			jaCatalog[id] = entry.defaultMessage
		}
		fs.writeFileSync(jaSourcePath, JSON.stringify(jaCatalog, null, 2) + '\n', 'utf8')

		validateIcuMessages('ja (extracted)', jaCatalog)

		for (const file of catalogFiles) {
			const catalog = JSON.parse(fs.readFileSync(file, 'utf8'))
			validateIcuMessages(path.basename(file), catalog)
		}

		try {
			execFileSync(
				formatjsBin,
				[
					'verify',
					'--source-locale',
					'ja',
					'--missing-keys',
					'--extra-keys',
					'--structural-equality',
					jaSourcePath,
					...catalogFiles
				],
				{ cwd: frontendDir, encoding: 'utf8', stdio: 'pipe' }
			)
		} catch (err) {
			const detail = [err?.stdout, err?.stderr].filter(Boolean).join('\n').trim()
			throw new Error(detail || (err instanceof Error ? err.message : String(err)))
		}

		return { count: Object.keys(jaCatalog).length, catalogs: catalogFiles.length }
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true })
	}
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
	const result = verifyTranslations()
	console.log(`i18n verified: ${result.count} messages across ${result.catalogs} translation catalog(s).`)
}
