import { LuPlus, LuX } from "react-icons/lu";
import { CONDITION_OPERATORS, type BindingCondition, type BindingWhere } from "../../api/assets";

const control = "min-w-0 rounded-md border border-white/10 bg-black/40 px-2 py-1.5 text-xs text-gray-100 outline-none transition placeholder:text-gray-600 focus:border-white/40";
const PLACEHOLDERS: Partial<Record<BindingCondition["operator"], string>> = { like: "STARLINK*", in: "a, b, c", matches: "^ISS" };

/** Conditions on the columns of the rows, joined by "and" or "or"; none means every row. */
export default function WhereField({ value, columns, onChange }: { value?: BindingWhere; columns: string[]; onChange: (value: BindingWhere) => void }) {
  const where: BindingWhere = { match: value?.match ?? "all", conditions: value?.conditions ?? [] };
  const setConditions = (conditions: BindingCondition[]) => onChange({ ...where, conditions });
  const patch = (index: number, change: Partial<BindingCondition>) =>
    setConditions(where.conditions.map((condition, position) => position === index ? { ...condition, ...change } : condition));
  return <div className="space-y-2">
    {where.conditions.length > 1 && <select className={`${control} w-full`} aria-label="Combine conditions" value={where.match}
      onChange={(event) => onChange({ ...where, match: event.target.value as BindingWhere["match"] })}>
      <option value="all">all conditions hold (and)</option>
      <option value="any">any condition holds (or)</option>
    </select>}
    <datalist id="where-columns">{columns.map((column) => <option key={column} value={column} />)}</datalist>
    {where.conditions.map((condition, index) => <div key={index} className="grid grid-cols-[1fr_1fr_auto] gap-1.5 rounded-md border border-white/10 p-1.5">
      <input className={control} list="where-columns" aria-label={`Column of condition ${index + 1}`} placeholder="column" value={condition.column}
        onChange={(event) => patch(index, { column: event.target.value })} />
      <select className={control} aria-label={`Operator of condition ${index + 1}`} value={condition.operator}
        onChange={(event) => patch(index, { operator: event.target.value as BindingCondition["operator"] })}>
        {CONDITION_OPERATORS.map((operator) => <option key={operator.value} value={operator.value}>{operator.label}</option>)}
      </select>
      <button type="button" className="rounded p-1 text-gray-500 hover:bg-white/10 hover:text-white" aria-label={`Remove condition ${index + 1}`}
        onClick={() => setConditions(where.conditions.filter((_, position) => position !== index))}><LuX className="h-3.5 w-3.5" /></button>
      <input className={`${control} col-span-3`} aria-label={`Value of condition ${index + 1}`} placeholder={PLACEHOLDERS[condition.operator] ?? "value"} value={condition.value}
        onChange={(event) => patch(index, { value: event.target.value })} />
    </div>)}
    {where.conditions.length === 0 && <div className="flex items-center gap-2 rounded-md border border-white/10 px-2.5 py-2 text-xs text-gray-200">
      <span className="min-w-0 flex-1">Every object</span>
      <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-gray-400">Default</span>
    </div>}
    <button type="button" className="flex items-center gap-1 text-xs text-gray-300 hover:text-white"
      onClick={() => setConditions([...where.conditions, { column: "name", operator: "like", value: "" }])}><LuPlus className="h-3.5 w-3.5" />Add a condition</button>
  </div>;
}
