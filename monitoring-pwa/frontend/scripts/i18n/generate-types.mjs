import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse, TYPE } from '@formatjs/icu-messageformat-parser'
import { getDefaultI18nConfig } from './config.mjs'

const IDENTIFIER_RE = /^[a-zA-Z_$][a-zA-Z0-9_$]*$/

function compareStrings(a, b) {
	return a < b ? -1 : a > b ? 1 : 0
}

function formatSingleQuoted(value) {
	const escaped = value
		.replace(/\\/g, '\\\\')
		.replace(/'/g, "\\'")
		.replace(/\n/g, '\\n')
		.replace(/\r/g, '\\r')
		.replace(/\t/g, '\\t')
	return `'${escaped}'`
}

function formatPropName(name) {
	return IDENTIFIER_RE.test(name) ? name : formatSingleQuoted(name)
}

function mergeArgTypes(id, argName, existing, incoming) {
	if (!existing) return incoming
	if (existing.kind === incoming.kind) {
		if (existing.kind !== 'select') return existing
		if (existing.hasOther && incoming.hasOther) {
			const literals = [...new Set([...existing.literals, ...incoming.literals])].sort(compareStrings)
			return { kind: 'select', literals, hasOther: true }
		}
		if (existing.hasOther) {
			return incoming
		}
		if (incoming.hasOther) {
			return existing
		}
		const incomingSet = new Set(incoming.literals)
		const intersection = existing.literals.filter((lit) => incomingSet.has(lit))
		if (intersection.length === 0) {
			throw new Error(`Incompatible select options for argument "${argName}" in message "${id}"`)
		}
		return { kind: 'select', literals: intersection, hasOther: false }
	}

	// {x, date}/{x, time} (Date | number) と {x, number}/{x, plural} (number) は number に絞れる
	if (
		(existing.kind === 'date' && incoming.kind === 'number') ||
		(existing.kind === 'number' && incoming.kind === 'date')
	) {
		return { kind: 'number' }
	}

	// {x} (無指定の string) は他の具体的な引数型と矛盾しないため、より強い型に絞る
	if (existing.kind === 'string' && (incoming.kind === 'select' || incoming.kind === 'number' || incoming.kind === 'date')) {
		return incoming
	}
	if ((existing.kind === 'select' || existing.kind === 'number' || existing.kind === 'date') && incoming.kind === 'string') {
		return existing
	}

	throw new Error(
		`Incompatible ICU argument types for "${argName}" in message "${id}": ${existing.kind} vs ${incoming.kind}`
	)
}

function addArgType(id, argsMap, argName, argType) {
	const merged = mergeArgTypes(id, argName, argsMap.get(argName), argType)
	argsMap.set(argName, merged)
}

function collectAstArgs(id, elements, argsMap) {
	for (const el of elements) {
		switch (el.type) {
			case TYPE.literal:
			case TYPE.pound:
				break
			case TYPE.tag:
				throw new Error(`Rich text tag "<${el.value}>" is not supported in message "${id}"`)
			case TYPE.argument:
				addArgType(id, argsMap, el.value, { kind: 'string' })
				break
			case TYPE.number:
				addArgType(id, argsMap, el.value, { kind: 'number' })
				break
			case TYPE.date:
			case TYPE.time:
				addArgType(id, argsMap, el.value, { kind: 'date' })
				break
			case TYPE.plural:
				addArgType(id, argsMap, el.value, { kind: 'number' })
				for (const option of Object.values(el.options)) {
					collectAstArgs(id, option.value, argsMap)
				}
				break
			case TYPE.select: {
				const optionKeys = Object.keys(el.options)
				const hasOther = optionKeys.includes('other')
				const literals = optionKeys.filter((k) => k !== 'other').sort(compareStrings)
				addArgType(id, argsMap, el.value, { kind: 'select', literals, hasOther })
				for (const option of Object.values(el.options)) {
					collectAstArgs(id, option.value, argsMap)
				}
				break
			}
			default:
				throw new Error(`Unsupported ICU AST element type "${String(el.type)}" in message "${id}"`)
		}
	}
}

function formatArgType(argType) {
	switch (argType.kind) {
		case 'number':
			return 'number'
		case 'date':
			return 'Date | number'
		case 'string':
			return 'string'
		case 'select': {
			const parts = argType.literals.map(formatSingleQuoted)
			if (argType.hasOther) {
				parts.push('string')
			}
			return parts.length > 0 ? parts.join(' | ') : 'string'
		}
		default:
			throw new Error(`Unknown arg type kind: ${String(argType.kind)}`)
	}
}

export function extractMessageArgs(id, message) {
	const ast = parse(message)
	const argsMap = new Map()
	collectAstArgs(id, ast, argsMap)
	return argsMap
}

export function generateMessageArgsSource({
	catalog,
	typeName = 'MessageArgs',
	headerComment = '// このファイルは bun run i18n:types で自動生成される。手編集しないこと。'
}) {
	if (!catalog || typeof catalog !== 'object' || Array.isArray(catalog)) {
		throw new Error('Translation catalog must be a JSON object')
	}

	const keys = Object.keys(catalog).sort(compareStrings)
	const lines = [headerComment, '', `export type ${typeName} = {`]

	for (const id of keys) {
		const message = catalog[id]
		if (typeof message !== 'string') {
			throw new Error(`Expected string message for key "${id}"`)
		}
		const argsMap = extractMessageArgs(id, message)
		const argNames = [...argsMap.keys()].sort(compareStrings)
		if (argNames.length === 0) {
			lines.push(`\t${formatSingleQuoted(id)}: {}`)
		} else {
			const fields = argNames.map((name) => `${formatPropName(name)}: ${formatArgType(argsMap.get(name))}`)
			lines.push(`\t${formatSingleQuoted(id)}: { ${fields.join('; ')} }`)
		}
	}

	lines.push('}', '')
	return lines.join('\n')
}

export function generateMessageArgsFile({ catalogFile, outFile, typeName, headerComment }) {
	const catalog = JSON.parse(fs.readFileSync(catalogFile, 'utf8'))
	const source = generateMessageArgsSource({ catalog, typeName, headerComment })
	fs.mkdirSync(path.dirname(outFile), { recursive: true })
	fs.writeFileSync(outFile, source, 'utf8')
	return { count: Object.keys(catalog).length, outFile }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
	const config = getDefaultI18nConfig()
	const result = generateMessageArgsFile({
		catalogFile: config.sourceCatalogFile,
		outFile: config.generatedTypesFile
	})
	const relOut = path.relative(config.frontendDir, result.outFile)
	console.log(`Generated ${relOut} with ${result.count} message signatures.`)
}
