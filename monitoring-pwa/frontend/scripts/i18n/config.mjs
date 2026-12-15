import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const defaultFrontendDir = path.resolve(__dirname, '../..')

export const DEFAULT_KEY_NAMING_RULES = {
	segmentPattern: /^[a-z][a-zA-Z0-9]*$/,
	minDepth: 2,
	maxDepth: 4,
	exemptScopes: new Set(['common', 'error', 'ui', 'locale']),
	itemRoles: [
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
}

export function readSupportedLocaleCodes(typesI18nPath) {
	const src = fs.readFileSync(typesI18nPath, 'utf8')
	const match = src.match(/SUPPORTED_LOCALES\s*=\s*\[([\s\S]*?)\]\s*as const/)
	if (!match) {
		throw new Error(`Could not locate SUPPORTED_LOCALES in ${typesI18nPath}`)
	}
	const codes = []
	const codeRe = /code:\s*'([^']+)'/g
	let m
	while ((m = codeRe.exec(match[1])) !== null) {
		codes.push(m[1])
	}
	if (codes.length === 0) {
		throw new Error(`No locale codes found in SUPPORTED_LOCALES in ${typesI18nPath}`)
	}
	return codes
}

export function readDefaultLocaleCode(typesI18nPath) {
	const src = fs.readFileSync(typesI18nPath, 'utf8')
	const match = src.match(/DEFAULT_LOCALE(?:\s*:\s*Locale)?\s*=\s*'([^']+)'/)
	if (!match) {
		throw new Error(`Could not locate DEFAULT_LOCALE in ${typesI18nPath}`)
	}
	return match[1]
}

export function getDefaultI18nConfig(options = {}) {
	const opts = typeof options === 'string' ? { frontendDir: options } : options
	const frontendDir = opts.frontendDir ?? defaultFrontendDir
	const srcDir = opts.srcDir ?? path.join(frontendDir, 'src')
	const i18nDir = opts.i18nDir ?? path.join(srcDir, 'i18n')
	const localesDir = opts.localesDir ?? path.join(i18nDir, 'locales')
	const generatedDir = opts.generatedDir ?? path.join(i18nDir, 'generated')
	const generatedTypesFile = opts.generatedTypesFile ?? path.join(generatedDir, 'messageArgs.ts')
	const typesI18nPath = opts.typesI18nPath ?? path.join(frontendDir, 'src/types/i18n.ts')
	const supportedLocales = opts.supportedLocales ?? readSupportedLocaleCodes(typesI18nPath)
	const defaultLocale = opts.defaultLocale ?? readDefaultLocaleCode(typesI18nPath)

	return {
		frontendDir,
		srcDir,
		i18nDir,
		localesDir,
		generatedDir,
		generatedTypesFile,
		typesI18nPath,
		supportedLocales,
		defaultLocale,
		sourceCatalogFile: path.join(localesDir, `${defaultLocale}.json`),
		keyNamingRules: opts.keyNamingRules !== undefined ? opts.keyNamingRules : DEFAULT_KEY_NAMING_RULES
	}
}
