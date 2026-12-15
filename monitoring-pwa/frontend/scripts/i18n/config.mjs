import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const defaultFrontendDir = path.resolve(__dirname, '../..')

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

export function getDefaultI18nConfig(frontendDir = defaultFrontendDir) {
	const srcDir = path.join(frontendDir, 'src')
	const i18nDir = path.join(srcDir, 'i18n')
	const localesDir = path.join(i18nDir, 'locales')
	const generatedDir = path.join(i18nDir, 'generated')
	const generatedTypesFile = path.join(generatedDir, 'messageArgs.ts')
	const typesI18nPath = path.join(srcDir, 'types/i18n.ts')
	const supportedLocales = readSupportedLocaleCodes(typesI18nPath)
	const defaultLocale = readDefaultLocaleCode(typesI18nPath)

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
		sourceCatalogFile: path.join(localesDir, `${defaultLocale}.json`)
	}
}
