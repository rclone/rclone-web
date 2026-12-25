import type { OptionFieldOption } from '@/components/OptionField'

const DAY = 24 * 3600e9
const DURATION_UNITS = [
    ['y', 365 * DAY],
    ['M', 30 * DAY],
    ['w', 7 * DAY],
    ['d', DAY],
] as const
const SIZE_UNITS = [
    ['Pi', 2 ** 50],
    ['Ti', 2 ** 40],
    ['Gi', 2 ** 30],
    ['Mi', 2 ** 20],
    ['Ki', 2 ** 10],
] as const

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// Embedded structs, such as RulesOpt in the filter block, are not nested in the JSON
function fieldValue(block: unknown, fieldName: string) {
    const keys = fieldName.split('.')
    let value = block
    for (const [index, key] of keys.entries()) {
        if (!isRecord(value)) {
            return undefined
        }
        if (Object.hasOwn(value, key)) {
            value = value[key]
        } else if (index === keys.length - 1) {
            return undefined
        }
    }
    return value
}

function trimFraction(value: number, digits: number) {
    return value.toFixed(digits).replace(/\.?0+$/, '')
}

function formatDuration(nanoseconds: number) {
    if (nanoseconds >= 2 ** 63 - 1) {
        return 'off'
    }
    const unit = DURATION_UNITS.find(
        ([, size]) => Math.abs(nanoseconds) >= size && nanoseconds % size === 0
    )
    if (unit) {
        return `${nanoseconds / unit[1]}${unit[0]}`
    }

    const sign = nanoseconds < 0 ? '-' : ''
    const value = Math.abs(nanoseconds)
    if (value === 0) {
        return '0s'
    }
    if (value < 1e3) {
        return `${sign}${value}ns`
    }
    if (value < 1e6) {
        return `${sign}${trimFraction(value / 1e3, 3)}µs`
    }
    if (value < 1e9) {
        return `${sign}${trimFraction(value / 1e6, 6)}ms`
    }
    const hours = Math.floor(value / 3600e9)
    const minutes = Math.floor((value % 3600e9) / 60e9)
    const seconds = trimFraction((value % 60e9) / 1e9, 9)
    const prefix = hours > 0 ? `${hours}h${minutes}m` : minutes > 0 ? `${minutes}m` : ''
    return `${sign}${prefix}${seconds}s`
}

function formatSize(bytes: number) {
    if (bytes < 0) {
        return 'off'
    }
    if (bytes === 0) {
        return '0'
    }
    const unit = SIZE_UNITS.find(([, size]) => bytes % size === 0)
    return unit ? `${bytes / unit[1]}${unit[0]}` : `${bytes}B`
}

function formatList(values: unknown[], separator: string) {
    return values
        .map(String)
        .map((value) =>
            /^\s|["\r\n]/.test(value) || value.includes(separator)
                ? `"${value.replaceAll('"', '""')}"`
                : value
        )
        .join(separator)
}

function formatValue(type: string | null | undefined, value: unknown) {
    if (type === 'bool') {
        return value === true
    }
    if (value === null || value === undefined) {
        return type === 'Tristate' ? 'unset' : ''
    }
    if (Array.isArray(value)) {
        return formatList(value, type === 'SpaceSepList' ? ' ' : ',')
    }
    if (typeof value !== 'number') {
        return String(value)
    }
    switch (type) {
        case 'Duration':
            return formatDuration(value)
        case 'SizeSuffix':
            return formatSize(value)
        case 'FileMode':
            return value.toString(8).padStart(3, '0')
        default:
            return String(value)
    }
}

// Current values from /options/get, written as they would be on the command line
export function optionValues(
    options: Array<Pick<OptionFieldOption, 'Name' | 'FieldName' | 'Type'>>,
    block: unknown
): Record<string, string | boolean> {
    return Object.fromEntries(
        options.map((option) => [
            option.Name,
            formatValue(option.Type, fieldValue(block, option.FieldName)),
        ])
    )
}
