import type { Effort, PermissionMode } from '../../../shared/types'
import { useStore } from '../store'
import { effortChoices, isFixedVersion, modelChoices, shownEffort, shownModel } from '../util'

export const MODES: { value: PermissionMode; label: string; hint: string }[] = [
  { value: 'acceptEdits', label: 'Edits allowed', hint: 'Edits files freely, asks before running commands' },
  { value: 'default', label: 'Ask first', hint: 'Asks before edits and commands' },
  { value: 'plan', label: 'Plan only', hint: 'Researches and proposes a plan; changes nothing' },
  { value: 'bypassPermissions', label: 'Allow all', hint: 'Allows everything and never asks. Only for work you fully trust' }
]

/**
 * The models to choose from, as Claude Code lists them for this account: first
 * the names that always run their newest version, then the fixed earlier
 * versions in a group of their own.
 */
export function ModelOptions({ current, placeholder = true }: { current: string; placeholder?: boolean }): React.JSX.Element {
  const models = useStore((s) => s.models)
  const choices = modelChoices(models, current)
  const earlier = choices.filter(isFixedVersion)
  const option = (model: (typeof choices)[number]): React.JSX.Element => (
    <option key={model.value} value={model.value} title={model.description}>
      {model.label}
    </option>
  )
  return (
    <>
      {!current && placeholder && (
        <option value="" hidden>
          Model
        </option>
      )}
      {choices.filter((model) => !isFixedVersion(model)).map(option)}
      {earlier.length > 0 && <optgroup label="Earlier versions">{earlier.map(option)}</optgroup>}
    </>
  )
}

/**
 * How the agent runs: which model, how hard it thinks, what it may do without
 * asking. Always shows the model and effort that really run, by name.
 */
export function RunPickers({
  model,
  effort,
  mode,
  activeModel,
  activeEffort,
  live,
  onModel,
  onEffort,
  onMode
}: {
  model: string
  effort: Effort
  mode: PermissionMode
  /** What the last turn really ran on, for a thread that has had one. */
  activeModel?: string
  activeEffort?: string
  /** Whether a change applies to a turn that is already running. */
  live?: boolean
  onModel(value: string): void
  onEffort(value: Effort): void
  onMode(value: PermissionMode): void
}): React.JSX.Element {
  const models = useStore((s) => s.models)
  const shown = shownModel(models, model, activeModel)
  const shownLevel = shownEffort(models, effort, activeEffort)
  const applies = live ? ' A change applies right away, also while the agent is working.' : ''
  return (
    <div className="pickers">
      <select
        className="select quiet"
        value={shown}
        title={`Model${activeModel ? ` (${activeModel})` : ''}.${applies}`}
        onChange={(e) => onModel(e.target.value)}
      >
        <ModelOptions current={shown} />
      </select>
      <select
        className="select quiet"
        value={shownLevel}
        title={`How hard the model thinks before it answers. Higher is slower and costs more.${applies}`}
        onChange={(e) => onEffort(e.target.value as Effort)}
      >
        {!shownLevel && (
          <option value="" hidden>
            Effort
          </option>
        )}
        {effortChoices(models, shown, shownLevel).map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <select
        className={`select quiet ${mode === 'bypassPermissions' ? 'warn' : ''}`}
        value={mode}
        title={MODES.find((m) => m.value === mode)?.hint}
        onChange={(e) => onMode(e.target.value as PermissionMode)}
      >
        {MODES.map((option) => (
          <option key={option.value} value={option.value} title={option.hint}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  )
}
