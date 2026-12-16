import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const typesI18nPath = path.join(__dirname, 'src/types/i18n.ts')
const typesI18nSrc = fs.readFileSync(typesI18nPath, 'utf8')

function readSupportedLocaleCodes(src, filePath) {
	const match = src.match(/SUPPORTED_LOCALES\s*=\s*\[([\s\S]*?)\]\s*as const/)
	if (!match) {
		throw new Error(`Could not locate SUPPORTED_LOCALES in ${filePath}`)
	}
	const codes = []
	const codeRe = /code:\s*'([^']+)'/g
	let m
	while ((m = codeRe.exec(match[1])) !== null) {
		codes.push(m[1])
	}
	if (codes.length === 0) {
		throw new Error(`No locale codes found in SUPPORTED_LOCALES in ${filePath}`)
	}
	return codes
}

function readDefaultLocaleCode(src, filePath) {
	const match = src.match(/DEFAULT_LOCALE(?:\s*:\s*Locale)?\s*=\s*'([^']+)'/)
	if (!match) {
		throw new Error(`Could not locate DEFAULT_LOCALE in ${filePath}`)
	}
	return match[1]
}

/** @type {import('@nuage/ui/intl').NuageI18nConfig} */
// 同じ意味の文言は 1 つのキーにまとめ、字面が同じでも文脈・意味が異なるものは分ける（機械検査不可）。
export default {
	localesDir: 'src/i18n/locales',
	supportedLocales: readSupportedLocaleCodes(typesI18nSrc, typesI18nPath),
	sourceLocale: readDefaultLocaleCode(typesI18nSrc, typesI18nPath),
	generatedTypesFile: 'src/i18n/generated/messageArgs.ts',
	srcDir: 'src',
	i18nDir: 'src/i18n',
	hardcodedText: {
		// Nuage Notify はアプリ固有のブランド名のため翻訳せず許可する。
		allow: ['Nuage Notify']
	}
}
