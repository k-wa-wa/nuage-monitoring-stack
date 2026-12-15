import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from '@formatjs/icu-messageformat-parser'
import ts from 'typescript'
import { getDefaultI18nConfig } from './config.mjs'
import { generateMessageArgsSource } from './generate-types.mjs'

const DEFAULT_FORBIDDEN_IDENTIFIERS = new Set(['formatMessage', 'defineMessages', 'defineMessage', 'FormattedMessage'])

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

function hasValidRoleSuffix(segment, itemRoles) {
	return itemRoles.some((role) => {
		if (segment === role) return true
		const capitalized = role[0].toUpperCase() + role.slice(1)
		return segment.length > capitalized.length && segment.endsWith(capitalized)
	})
}

function validateKeyNames(label, catalog, keyNamingRules) {
	if (!keyNamingRules) return
	const { segmentPattern, minDepth, maxDepth, exemptScopes, itemRoles } = keyNamingRules
	const invalid = []
	for (const id of Object.keys(catalog)) {
		const segments = id.split('.')
		const validDepth = segments.length >= minDepth && segments.length <= maxDepth
		const validCamel = segments.every((seg) => segmentPattern.test(seg))
		const validRole = exemptScopes.has(segments[0]) || hasValidRoleSuffix(segments[segments.length - 1], itemRoles)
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

function isSubPath(targetPath, parentPath) {
	const rel = path.relative(parentPath, targetPath)
	return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

function collectSourceFiles(dir, excludedDirs = []) {
	const files = []
	if (!fs.existsSync(dir)) return files
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const fullPath = path.join(dir, entry.name)
		if (entry.isDirectory()) {
			if (excludedDirs.some((ex) => isSubPath(fullPath, ex))) continue
			files.push(...collectSourceFiles(fullPath, excludedDirs))
		} else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
			files.push(fullPath)
		}
	}
	return files.sort()
}

function parseSourceFile(filePath) {
	const code = fs.readFileSync(filePath, 'utf8')
	const scriptKind = filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
	return ts.createSourceFile(filePath, code, ts.ScriptTarget.Latest, true, scriptKind)
}

export function collectUsedStringLiterals({ srcDir, excludedDirs }) {
	const literals = new Set()
	const files = collectSourceFiles(srcDir, excludedDirs)
	for (const file of files) {
		const sf = parseSourceFile(file)
		const visit = (node) => {
			if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
				literals.add(node.text)
			}
			ts.forEachChild(node, visit)
		}
		visit(sf)
	}
	return literals
}

export function findForbiddenI18nUsages({
	srcDir,
	i18nDir,
	forbiddenIdentifiers = DEFAULT_FORBIDDEN_IDENTIFIERS
}) {
	const violations = []
	const files = collectSourceFiles(srcDir, [i18nDir])
	for (const file of files) {
		const sf = parseSourceFile(file)
		const visit = (node) => {
			if (ts.isIdentifier(node) && forbiddenIdentifiers.has(node.text)) {
				const { line, character } = sf.getLineAndCharacterOfPosition(node.getStart(sf))
				const relPath = path.relative(srcDir, file).replace(/\\/g, '/')
				violations.push(`${relPath}:${line + 1}:${character + 1} (${node.text})`)
			}
			ts.forEachChild(node, visit)
		}
		visit(sf)
	}
	return violations
}

function verifyGeneratedTypesFreshness({ sourceCatalog, generatedTypesFile }) {
	const expected = generateMessageArgsSource({ catalog: sourceCatalog })
	if (!fs.existsSync(generatedTypesFile)) {
		throw new Error(
			`Generated i18n types file is missing: ${generatedTypesFile}. Run "bun run i18n:types".`
		)
	}
	const actual = fs.readFileSync(generatedTypesFile, 'utf8')
	if (actual !== expected) {
		throw new Error(
			`Generated i18n types are out of date (${path.basename(generatedTypesFile)}). Run "bun run i18n:types".`
		)
	}
}

export function verifyTranslations(options = {}) {
	const config = getDefaultI18nConfig({
		frontendDir: options.frontendDir,
		srcDir: options.srcDir,
		i18nDir: options.i18nDir,
		localesDir: options.localesDir,
		generatedDir: options.generatedDir,
		generatedTypesFile: options.generatedTypesFile,
		typesI18nPath: options.typesI18nPath,
		supportedLocales: options.supportedLocales,
		defaultLocale: options.sourceLocale,
		keyNamingRules: options.keyNamingRules
	})
	const hasCustomCatalogFiles = options.catalogFiles !== undefined
	const catalogFiles =
		options.catalogFiles ??
		fs
			.readdirSync(config.localesDir)
			.filter((name) => name.endsWith('.json'))
			.sort()
			.map((name) => path.join(config.localesDir, name))
	const generatedTypesFile =
		options.generatedTypesFile !== undefined
			? options.generatedTypesFile
			: hasCustomCatalogFiles
				? null
				: config.generatedTypesFile
	const formatjsBin = options.formatjsBin ?? path.join(config.frontendDir, 'node_modules/.bin/formatjs')
	const checkForbiddenApis = options.checkForbiddenApis ?? !hasCustomCatalogFiles
	const forbiddenIdentifiers = options.forbiddenIdentifiers
		? new Set(options.forbiddenIdentifiers)
		: DEFAULT_FORBIDDEN_IDENTIFIERS

	const catalogByLocale = new Map()
	for (const file of catalogFiles) {
		const localeCode = path.basename(file, '.json')
		if (catalogByLocale.has(localeCode)) {
			throw new Error(`Duplicate translation catalog for locale "${localeCode}": ${file}`)
		}
		catalogByLocale.set(localeCode, file)
	}

	for (const code of config.supportedLocales) {
		if (!catalogByLocale.has(code)) {
			const expectedPath = path.join(config.localesDir, `${code}.json`)
			throw new Error(`Missing translation catalog for supported locale "${code}": ${expectedPath}`)
		}
	}

	const sourceFile = catalogByLocale.get(config.defaultLocale)
	if (!sourceFile) {
		const expectedPath = path.join(config.localesDir, `${config.defaultLocale}.json`)
		throw new Error(`Missing source locale catalog "${config.defaultLocale}": ${expectedPath}`)
	}

	const parsedCatalogs = new Map()
	for (const file of catalogFiles) {
		const catalog = JSON.parse(fs.readFileSync(file, 'utf8'))
		validateIcuMessages(path.basename(file), catalog)
		parsedCatalogs.set(file, catalog)
	}

	const sourceCatalog = parsedCatalogs.get(sourceFile)
	const usedLiterals =
		options.usedStringLiterals ??
		collectUsedStringLiterals({ srcDir: config.srcDir, excludedDirs: [config.localesDir, config.generatedDir] })
	const unusedKeys = Object.keys(sourceCatalog)
		.filter((id) => !usedLiterals.has(id))
		.sort()
	if (unusedKeys.length > 0) {
		throw new Error(`Unused keys in ${path.basename(sourceFile)} (not found in code): ${unusedKeys.join(', ')}`)
	}

	try {
		execFileSync(
			formatjsBin,
			[
				'verify',
				'--source-locale',
				config.defaultLocale,
				'--missing-keys',
				'--extra-keys',
				'--structural-equality',
				...catalogFiles
			],
			{ cwd: config.frontendDir, encoding: 'utf8', stdio: 'pipe' }
		)
	} catch (err) {
		const detail = [err?.stdout, err?.stderr].filter(Boolean).join('\n').trim()
		throw new Error(detail || (err instanceof Error ? err.message : String(err)))
	}

	for (const [file, catalog] of parsedCatalogs) {
		const label = path.basename(file)
		validateKeyOrder(label, catalog)
		validateKeyNames(label, catalog, config.keyNamingRules)
	}

	if (generatedTypesFile) {
		verifyGeneratedTypesFreshness({ sourceCatalog, generatedTypesFile })
	}

	if (checkForbiddenApis) {
		const forbidden = findForbiddenI18nUsages({
			srcDir: config.srcDir,
			i18nDir: config.i18nDir,
			forbiddenIdentifiers
		})
		if (forbidden.length > 0) {
			throw new Error(
				`Forbidden direct react-intl message API usage outside src/i18n (use t() instead): ${forbidden.join(', ')}`
			)
		}
	}

	return { count: Object.keys(sourceCatalog).length, catalogs: catalogFiles.length }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
	const result = verifyTranslations()
	console.log(`i18n verified: ${result.count} messages across ${result.catalogs} translation catalog(s).`)
}
