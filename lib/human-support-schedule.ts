import { getRedisClient } from "./redis"
import type { DaySchedule } from "./types"
import {
  excepcionQueCubre,
  getExcepcionesDeAtencion,
  hoyEnLaZona,
  type ExcepcionDeAtencion,
} from "./human-support-excepciones"

const SCHEDULE_PREFIX = "human_support_schedule:"
const SCHEDULE_TTL = 365 * 24 * 60 * 60 // 1 año

// ─── Redis helpers ────────────────────────────────────────────────────────────

export async function getHumanSupportSchedule(configId: string): Promise<DaySchedule[]> {
  const redis = getRedisClient()
  if (!redis) return []
  const raw = await redis.get(`${SCHEDULE_PREFIX}${configId}`)
  if (!raw) return []
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export async function setHumanSupportSchedule(
  configId: string,
  schedule: DaySchedule[],
): Promise<void> {
  const redis = getRedisClient()
  if (!redis) return
  await redis.set(`${SCHEDULE_PREFIX}${configId}`, JSON.stringify(schedule))
  await redis.expire(`${SCHEDULE_PREFIX}${configId}`, SCHEDULE_TTL)
}

// ─── Schedule checker ─────────────────────────────────────────────────────────

/**
 * ¿Hay atención humana ahora, y si no, por qué? (17/12/2026)
 *
 * ── Por qué un veredicto y no un booleano ──────────────────────────────────
 *
 * Porque "hoy es feriado" y "son las 8 de la mañana" llevan a mensajes
 * distintos: en el primero no sirve decirle al paciente que vuelva dentro del
 * horario, porque hoy ese horario no existe. El motivo viaja con la respuesta
 * para que quien le habla al paciente pueda elegir qué decirle.
 */
export type VeredictoDeAtencion =
  | { disponible: true }
  /** Hoy la clínica no atiende: feriado, vacaciones, lo que haya cargado. */
  | { disponible: false; motivo: "dia_sin_atencion"; excepcion: ExcepcionDeAtencion }
  /** El día sí se atiende, pero no a esta hora. */
  | { disponible: false; motivo: "fuera_de_horario" }

/**
 * El veredicto, a partir de la grilla y de los días cargados como sin atención.
 *
 * ── Las excepciones se miran PRIMERO, y eso no es un detalle ───────────────
 *
 * Una grilla vacía significa "sin restricciones" y devuelve disponible: así
 * tiene que ser, porque leer "no configuró horarios" como "no atiende nunca"
 * apagaría la función para toda clínica que encendió el switch y no tocó la
 * grilla. Pero si las excepciones se evaluaran después de ese atajo, la clínica
 * sin grilla —que son varias— seguiría ofreciendo atención el 25 de diciembre
 * aunque lo haya cargado. El feriado vale por sí solo.
 *
 * ── Las excepciones no se pueden olvidar ───────────────────────────────────
 *
 * El parámetro es obligatorio. Antes esto era `isWithinHumanSupportHours`, que
 * tomaba sólo la grilla, y la llamaban seis lugares distintos: agregar los
 * feriados como un chequeo aparte habría significado acordarse en los seis, hoy
 * y en cada rama que se agregue mañana. Es exactamente la forma de error que ya
 * nos costó el menú del paciente nuevo y las dos copias del `intentMap`.
 */
export function evaluarAtencionHumana(
  schedule: DaySchedule[],
  excepciones: ExcepcionDeAtencion[],
  timezone: string = "America/Argentina/Buenos_Aires",
): VeredictoDeAtencion {
  const excepcion = excepcionQueCubre(excepciones, hoyEnLaZona(timezone))
  if (excepcion) return { disponible: false, motivo: "dia_sin_atencion", excepcion }

  const enabledDays = schedule.filter((d) => d.enabled && d.periods?.length > 0)
  if (enabledDays.length === 0) return { disponible: true } // sin restricciones

  // La hora actual en la zona de la clínica.
  const now = new Date()
  const localStr = now.toLocaleString("en-US", { timeZone: timezone })
  const local = new Date(localStr)

  const currentDayOfWeek = local.getDay() // 0=domingo … 6=sábado
  const currentMinutes = local.getHours() * 60 + local.getMinutes()

  const todaySchedule = enabledDays.find((d) => d.dayOfWeek === currentDayOfWeek)
  if (!todaySchedule) return { disponible: false, motivo: "fuera_de_horario" }

  const dentro = todaySchedule.periods.some((p) => {
    const start = timeToMinutes(p.startTime)
    const end = timeToMinutes(p.endTime)
    return currentMinutes >= start && currentMinutes < end
  })

  return dentro ? { disponible: true } : { disponible: false, motivo: "fuera_de_horario" }
}

/**
 * El veredicto de una clínica, leyendo las dos cosas de Redis.
 *
 * Es la puerta por la que entran todos los llamadores. Que la lectura de las
 * excepciones viva acá adentro y no en cada uno es lo que hace que no se pueda
 * atender un feriado por olvido.
 */
export async function evaluarAtencionHumanaDeLaClinica(
  configId: string,
  timezone: string = "America/Argentina/Buenos_Aires",
): Promise<VeredictoDeAtencion & { horarios: DaySchedule[] }> {
  const [horarios, excepciones] = await Promise.all([
    getHumanSupportSchedule(configId),
    getExcepcionesDeAtencion(configId),
  ])

  // Los horarios vuelven con el veredicto porque casi todos los llamadores los
  // necesitan después para decirle al paciente cuándo sí: pedirlos de nuevo
  // sería una segunda lectura de lo mismo.
  return { ...evaluarAtencionHumana(horarios, excepciones, timezone), horarios }
}

function timeToMinutes(time: string): number {
  const [h, m] = time.split(":").map(Number)
  return (h || 0) * 60 + (m || 0)
}

// ─── Human-readable formatter ─────────────────────────────────────────────────

const DAYS_SHORT: Record<number, string> = {
  0: "dom",
  1: "lun",
  2: "mar",
  3: "mié",
  4: "jue",
  5: "vie",
  6: "sáb",
}

/**
 * Returns a compact, patient-facing summary of support hours.
 * Example: "lunes a viernes de 9:00 a 18:00" or
 *          "lun, mié, vie de 9:00 a 18:00" or
 *          "lunes a viernes de 9:00 a 13:00 y de 15:00 a 18:00"
 */
export function formatSupportHoursForPatient(schedule: DaySchedule[]): string {
  const enabled = schedule
    .filter((d) => d.enabled && d.periods?.length > 0)
    .sort((a, b) => {
      // Sort Mon-Sun: 1,2,3,4,5,6,0
      const order = [1, 2, 3, 4, 5, 6, 0]
      return order.indexOf(a.dayOfWeek) - order.indexOf(b.dayOfWeek)
    })

  if (enabled.length === 0) return ""

  // Check if all days share the same periods (most common case)
  const firstPeriods = JSON.stringify(enabled[0].periods)
  const allSamePeriods = enabled.every((d) => JSON.stringify(d.periods) === firstPeriods)

  const periodsStr = enabled[0].periods
    .map((p) => `de ${formatTime(p.startTime)} a ${formatTime(p.endTime)}`)
    .join(" y ")

  if (allSamePeriods) {
    const daysStr = compressDays(enabled.map((d) => d.dayOfWeek))
    return `${daysStr} ${periodsStr}`
  }

  // Fallback: list each day separately
  return enabled
    .map((d) => {
      const dayName = DAYS_SHORT[d.dayOfWeek]
      const times = d.periods
        .map((p) => `de ${formatTime(p.startTime)} a ${formatTime(p.endTime)}`)
        .join(" y ")
      return `${dayName} ${times}`
    })
    .join(", ")
}

/**
 * Devuelve una línea por cada día habilitado, ej: ["lun de 9h a 18h", "sáb de 9h a 0h"].
 * Útil para listar los horarios en formato de viñetas.
 */
export function formatSupportHoursLines(schedule: DaySchedule[]): string[] {
  const order = [1, 2, 3, 4, 5, 6, 0]
  return schedule
    .filter((d) => d.enabled && d.periods?.length > 0)
    .sort((a, b) => order.indexOf(a.dayOfWeek) - order.indexOf(b.dayOfWeek))
    .map((d) => {
      const times = d.periods
        .map((p) => `de ${formatTime(p.startTime)} a ${formatTime(p.endTime)}`)
        .join(" y ")
      return `${DAYS_SHORT[d.dayOfWeek]} ${times}`
    })
}

function formatTime(time: string): string {
  const [h, m] = time.split(":")
  const hour = parseInt(h, 10)
  const min = m === "00" ? "" : `:${m}`
  return `${hour}${min}h`
}

/**
 * Compresses consecutive day numbers into ranges.
 * [1,2,3,4,5] → "lunes a viernes"
 * [1,3,5]     → "lun, mié, vie"
 */
function compressDays(days: number[]): string {
  const order = [1, 2, 3, 4, 5, 6, 0]
  const sorted = [...days].sort((a, b) => order.indexOf(a) - order.indexOf(b))

  const DAYS_FULL: Record<number, string> = {
    0: "domingo",
    1: "lunes",
    2: "martes",
    3: "miércoles",
    4: "jueves",
    5: "viernes",
    6: "sábado",
  }

  // Try to find a single consecutive range
  if (sorted.length >= 3) {
    let consecutive = true
    for (let i = 1; i < sorted.length; i++) {
      const prev = order.indexOf(sorted[i - 1])
      const curr = order.indexOf(sorted[i])
      if (curr !== prev + 1) {
        consecutive = false
        break
      }
    }
    if (consecutive) {
      const first = DAYS_FULL[sorted[0]]
      const last = DAYS_FULL[sorted[sorted.length - 1]]
      return `${first} a ${last}`
    }
  }

  if (sorted.length === 1) return DAYS_FULL[sorted[0]]
  if (sorted.length === 2) return `${DAYS_FULL[sorted[0]]} y ${DAYS_FULL[sorted[1]]}`

  return sorted.map((d) => DAYS_SHORT[d]).join(", ")
}
