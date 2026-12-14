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

function readDefaultLocaleCode() {
	const src = fs.readFileSync(typesI18nPath, 'utf8')
	const match = src.match(/DEFAULT_LOCALE(?:\s*:\s*Locale)?\s*=\s*'([^']+)'/)
	if (!match) {
		throw new Error('Could not locate DEFAULT_LOCALE in src/types/i18n.ts')
	}
	return match[1]
}

function validateIcuMessages(label, catalog) {
	if (!catalog || typeof catalog !== 'object' || Array.isArray(catalog)) {
		throw new Error(`[${label}] Translation catalog must be a JSON object`)
	}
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

const KEY_SEGMENT_RE = /^[a-z][a-zA-Z0-9]*$/
const EXEMPT_KEY_SCOPES = new Set(['common', 'error', 'ui', 'locale'])
const ITEM_ROLES = [
	'title',
	'subtitle',
	'label',
	'ariaLabel',
	'placeholder',
	'description',
	'note',
	'empty',
	'toast',
	'alt',
	'text'
]

function hasValidRoleSuffix(segment) {
	return ITEM_ROLES.some((role) => {
		if (segment === role) return true
		const capitalized = role[0].toUpperCase() + role.slice(1)
		return segment.length > capitalized.length && segment.endsWith(capitalized)
	})
}

function validateKeyNames(label, catalog) {
	const invalid = []
	for (const id of Object.keys(catalog)) {
		const segments = id.split('.')
		const validDepth = segments.length >= 2 && segments.length <= 4
		const validCamel = segments.every((seg) => KEY_SEGMENT_RE.test(seg))
		const validRole = EXEMPT_KEY_SCOPES.has(segments[0]) || hasValidRoleSuffix(segments[segments.length - 1])
		if (!validDepth || !validCamel || !validRole) {
			invalid.push(id)
		}
	}
	if (invalid.length > 0) {
		throw new Error(`[${label}] Invalid i18n key name(s): ${invalid.join(', ')}`)
	}
}

function validateKeyOrder(label, catalog) {
	const keys = Object.keys(catalog)
	const sorted = [...keys].sort()
	for (let i = 0; i < keys.length; i++) {
		if (keys[i] !== sorted[i]) {
			throw new Error(
				`[${label}] Keys must be sorted in lexicographical order (found "${keys[i]}" before "${sorted[i]}")`
			)
		}
	}
}

export function extractCodeMessageIds() {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nuage-i18n-'))
	try {
		const extractedPath = path.join(tmpDir, 'extracted.json')
		execFileSync(
			formatjsBin,
			['extract', 'src/**/*.{ts,tsx}', '--throws', '--out-file', extractedPath],
			{ cwd: frontendDir, stdio: 'pipe' }
		)
		const extracted = JSON.parse(fs.readFileSync(extractedPath, 'utf8'))
		return Object.keys(extracted).sort()
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true })
	}
}

export function verifyTranslations({
	catalogFiles = fs
		.readdirSync(localesDir)
		.filter((name) => name.endsWith('.json'))
		.sort()
		.map((name) => path.join(localesDir, name)),
	supportedLocales = readSupportedLocaleCodes(),
	sourceLocale = readDefaultLocaleCode(),
	codeMessageIds
} = {}) {
	const catalogByLocale = new Map()
	for (const file of catalogFiles) {
		const localeCode = path.basename(file, '.json')
		if (catalogByLocale.has(localeCode)) {
			throw new Error(`Duplicate translation catalog for locale "${localeCode}": ${file}`)
		}
		catalogByLocale.set(localeCode, file)
	}

	for (const code of supportedLocales) {
		if (!catalogByLocale.has(code)) {
			const expectedPath = path.join(localesDir, `${code}.json`)
			throw new Error(`Missing translation catalog for supported locale "${code}": ${expectedPath}`)
		}
	}

	const sourceFile = catalogByLocale.get(sourceLocale)
	if (!sourceFile) {
		const expectedPath = path.join(localesDir, `${sourceLocale}.json`)
		throw new Error(`Missing source locale catalog "${sourceLocale}": ${expectedPath}`)
	}

	const parsedCatalogs = new Map()
	for (const file of catalogFiles) {
		const catalog = JSON.parse(fs.readFileSync(file, 'utf8'))
		validateIcuMessages(path.basename(file), catalog)
		parsedCatalogs.set(file, catalog)
	}

	const sourceCatalog = parsedCatalogs.get(sourceFile)
	const expectedIds = new Set(codeMessageIds ?? extractCodeMessageIds())
	const sourceIds = new Set(Object.keys(sourceCatalog))

	const missingInSource = [...expectedIds].filter((id) => !sourceIds.has(id)).sort()
	if (missingInSource.length > 0) {
		throw new Error(
			`Missing keys in ${path.basename(sourceFile)} (used in code): ${missingInSource.join(', ')}`
		)
	}

	const extraInSource = [...sourceIds].filter((id) => !expectedIds.has(id)).sort()
	if (extraInSource.length > 0) {
		throw new Error(
			`Extra keys in ${path.basename(sourceFile)} (unused in code): ${extraInSource.join(', ')}`
		)
	}

	try {
		execFileSync(
			formatjsBin,
			[
				'verify',
				'--source-locale',
				sourceLocale,
				'--missing-keys',
				'--extra-keys',
				'--structural-equality',
				...catalogFiles
			],
			{ cwd: frontendDir, encoding: 'utf8', stdio: 'pipe' }
		)
	} catch (err) {
		const detail = [err?.stdout, err?.stderr].filter(Boolean).join('\n').trim()
		throw new Error(detail || (err instanceof Error ? err.message : String(err)))
	}

	for (const [file, catalog] of parsedCatalogs) {
		const label = path.basename(file)
		validateKeyOrder(label, catalog)
		validateKeyNames(label, catalog)
	}

	return { count: Object.keys(sourceCatalog).length, catalogs: catalogFiles.length }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
	const result = verifyTranslations()
	console.log(`i18n verified: ${result.count} messages across ${result.catalogs} translation catalog(s).`)
}
