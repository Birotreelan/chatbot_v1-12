/**
 * Obtiene la hora actual en Argentina (0-23)
 * @returns Hora en formato 24h (0-23)
 */
export function getArgentinaHour(): number {
  const argentinaTime = new Date().toLocaleString("en-US", { 
    timeZone: "America/Argentina/Buenos_Aires",
    hour: "numeric",
    hour12: false 
  })
  return parseInt(argentinaTime, 10)
}

/**
 * Obtiene el periodo del dia en Argentina
 * @returns 'morning' (5-11), 'afternoon' (12-17), 'evening' (18-21), 'night' (22-4)
 */
export function getArgentinaTimeOfDay(): 'morning' | 'afternoon' | 'evening' | 'night' {
  const hour = getArgentinaHour()
  
  if (hour >= 5 && hour < 12) return 'morning'
  if (hour >= 12 && hour < 18) return 'afternoon'
  if (hour >= 18 && hour < 22) return 'evening'
  return 'night'
}

/**
 * Obtiene la fecha y hora actual en formato argentino
 * @returns String con la fecha y hora en formato: "DD/MM/YYYY HH:MM:SS"
 */
export function getArgentinaDateTime(): string {
  // Crear una fecha con la zona horaria de Argentina (GMT-3)
  const options: Intl.DateTimeFormatOptions = {
    timeZone: "America/Argentina/Buenos_Aires",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }

  const formatter = new Intl.DateTimeFormat("es-AR", options)
  const parts = formatter.formatToParts(new Date())

  // Construir el string de fecha y hora en formato argentino
  const dateObj: Record<string, string> = {}
  parts.forEach((part) => {
    dateObj[part.type] = part.value
  })

  return `${dateObj.day}/${dateObj.month}/${dateObj.year} ${dateObj.hour}:${dateObj.minute}:${dateObj.second}`
}

/**
 * Estado temporal de un turno respecto al momento actual en Argentina.
 *
 * - futuro:     más de 4 horas en el futuro (o fecha futura)
 * - proximo:    hoy, dentro de las próximas 4 horas
 * - en_curso:   hoy, pasó hace 0-60 minutos (paciente puede llegar tarde)
 * - pasado_hoy: hoy, pasó hace más de 60 minutos
 * - pasado:     fecha anterior a hoy
 */
export type TurnoTemporalStatus = 'futuro' | 'proximo' | 'en_curso' | 'pasado_hoy' | 'pasado'

/**
 * Obtiene la fecha y hora actual en Argentina como partes discretas.
 */
function getArgentinaDateParts(): { date: string; totalMinutes: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Argentina/Buenos_Aires",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date())

  const p: Record<string, string> = {}
  parts.forEach(part => { p[part.type] = part.value })

  // en-CA produce YYYY-MM-DD directamente
  const date = `${p.year}-${p.month}-${p.day}`
  const totalMinutes = parseInt(p.hour, 10) * 60 + parseInt(p.minute, 10)
  return { date, totalMinutes }
}

/**
 * Determina el estado temporal de un turno respecto al momento actual.
 * @param fecha - Fecha del turno en formato YYYY-MM-DD
 * @param hora  - Hora del turno en formato HH:MM o HH:MM:SS (opcional)
 */
export function getTurnoTemporalStatus(fecha: string, hora?: string): TurnoTemporalStatus {
  try {
    const { date: today, totalMinutes: nowMinutes } = getArgentinaDateParts()

    if (fecha < today) return 'pasado'
    if (fecha > today) {
      // Fecha futura: verificar si es mañana muy temprano vs. hoy tarde de noche
      return 'futuro'
    }

    // Mismo día — comparar horas
    if (!hora) return 'en_curso'

    const [hh, mm] = hora.split(":").map(Number)
    const turnoMinutes = hh * 60 + mm
    const diffMinutes = turnoMinutes - nowMinutes  // positivo = futuro, negativo = pasado

    if (diffMinutes > 240) return 'futuro'     // más de 4h en el futuro
    if (diffMinutes > 0)   return 'proximo'    // hoy, dentro de las próximas 4h
    if (diffMinutes >= -60) return 'en_curso'  // pasó hace 0-60 min
    return 'pasado_hoy'                        // pasó hace más de 60 min hoy
  } catch {
    return 'futuro' // en caso de error, asumir futuro (más seguro)
  }
}

/**
 * Formatea una fecha con el día de la semana en español usando la zona horaria de Argentina
 * @param dateString - Fecha en formato ISO (YYYY-MM-DD) o cualquier formato parseable
 * @returns String con formato: "día_de_semana DD de mes de YYYY" (ej: "viernes 7 de noviembre de 2025")
 */
/**
 * Una fecha de turno, interpretada como el día que dice (30/11/2026).
 *
 * ── El error que evita ────────────────────────────────────────────────────
 *
 * `new Date("2026-12-04")` NO es el 4 de diciembre a la medianoche de acá: el
 * estándar manda interpretar una fecha sin hora como medianoche UTC. En
 * Argentina —UTC−3— eso es el 3 de diciembre a las 21:00, así que cualquier
 * cosa que la imprima muestra el día ANTERIOR.
 *
 * Es el bug que reportó Nicolás en el panel de atención el 30/11: un turno del
 * 4/12 figuraba como 3/12.
 *
 * ── Por qué al mediodía ───────────────────────────────────────────────────
 *
 * Se arma con el constructor de año/mes/día, que sí usa la zona local, y se
 * fija a las 12:00. La hora del medio es la que aguanta cualquier
 * desplazamiento razonable —husos de ±12, cambios de horario de verano— sin
 * cruzar a otro día. A las 00:00 alcanzaría una hora de corrimiento para
 * volver al problema.
 *
 * ── Y por qué una función y no la línea repetida ──────────────────────────
 *
 * Porque la línea YA estaba repetida en seis lugares —`T12:00:00` en los
 * templates de reagendamiento, en los del NLU, en direct-response-templates— y
 * faltaba justamente en los tres paneles. Un truco copiado es un truco que
 * alguien no copia.
 */
export function parsearFechaDeTurno(dateString: string): Date | null {
  if (!dateString) return null

  const soloFecha = /^\d{4}-\d{2}-\d{2}$/.test(dateString)
  const date = soloFecha
    ? (() => {
        const [year, month, day] = dateString.split("-").map(Number)
        return new Date(year, month - 1, day, 12, 0, 0)
      })()
    : new Date(dateString)

  return isNaN(date.getTime()) ? null : date
}

/**
 * La fecha corta que muestran los paneles de atención: "4 dic".
 *
 * Devuelve el texto original si no se puede interpretar: en una ficha de
 * paciente, un dato crudo es más útil que un "Fecha inválida" que esconde lo
 * que la clínica tiene cargado.
 */
export function formatearFechaCorta(dateString: string): string {
  const date = parsearFechaDeTurno(dateString)
  if (!date) return dateString
  return date.toLocaleDateString("es-AR", { day: "numeric", month: "short" })
}

export function formatDateWithDayOfWeek(dateString: string): string {
  try {
    const date = parsearFechaDeTurno(dateString) ?? new Date(NaN)

    if (isNaN(date.getTime())) {
      console.error("[DATE-UTILS] Invalid date string:", dateString)
      return dateString // Return original if parsing fails
    }

    // Format with day of week in Spanish - removing timeZone option to use local interpretation
    const options: Intl.DateTimeFormatOptions = {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    }

    const formatter = new Intl.DateTimeFormat("es-AR", options)
    return formatter.format(date)
  } catch (error) {
    console.error("[DATE-UTILS] Error formatting date:", error)
    return dateString // Return original if error occurs
  }
}

/**
 * Extrae y formatea la fecha de un string que puede contener una fecha en varios formatos
 * @param text - Texto que puede contener una fecha
 * @returns Fecha formateada con día de la semana o el texto original
 */
export function extractAndFormatDate(text: string): string {
  if (!text) return text

  // Try to match ISO format (YYYY-MM-DD)
  const isoMatch = text.match(/(\d{4}-\d{2}-\d{2})/)
  if (isoMatch) {
    const formatted = formatDateWithDayOfWeek(isoMatch[1])
    return text.replace(isoMatch[1], formatted)
  }

  // Try to match DD/MM/YYYY format
  const ddmmyyyyMatch = text.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/)
  if (ddmmyyyyMatch) {
    const [, day, month, year] = ddmmyyyyMatch
    const isoDate = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`
    const formatted = formatDateWithDayOfWeek(isoDate)
    return text.replace(ddmmyyyyMatch[0], formatted)
  }

  return text
}

/**
 * Retorna el saludo de despedida dinámico según la hora del día en Argentina
 * - 5:00 a 11:59: "¡Que tengas un excelente día!"
 * - 12:00 a 17:59: "¡Que disfrutes la tarde!"
 * - 18:00 a 21:59: "¡Que tengas buena noche!"
 * - 22:00 a 4:59: "¡Que descanses!"
 */
export function getTimeBasedGreeting(): string {
  const hour = getArgentinaHour()

  if (hour >= 5 && hour < 12) {
    return "¡Que tengas un excelente día!"
  } else if (hour >= 12 && hour < 18) {
    return "¡Que disfrutes la tarde!"
  } else if (hour >= 18 && hour < 22) {
    return "¡Que tengas buena noche!"
  } else {
    return "¡Que descanses!"
  }
}
