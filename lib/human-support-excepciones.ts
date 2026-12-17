/**
 * Los días en que la clínica no atiende, por encima de la grilla semanal
 * (17/12/2026).
 *
 * ── Qué problema resuelve ──────────────────────────────────────────────────
 *
 * La grilla de `human-support-schedule.ts` dice "los martes de 9 a 18". No sabe
 * nada de feriados ni de vacaciones, así que el 25 de diciembre el bot ofrecía
 * hablar con una persona que no estaba, el paciente esperaba, y la conversación
 * quedaba abierta hasta que alguien la cerraba a mano al volver.
 *
 * ── Por qué rangos y no una lista de fechas ────────────────────────────────
 *
 * Porque el caso real no es el feriado suelto sino las vacaciones: "del 1 al 15
 * de enero no hay nadie". Con fechas sueltas eso son quince casillas que alguien
 * tiene que cargar sin equivocarse, y basta que se saltee una para que el bot
 * ofrezca atención ese día. Un día suelto es un rango de un día: `desde` y
 * `hasta` iguales, y no hay dos formas de guardar lo mismo.
 *
 * ── Por qué el motivo lo ve el paciente ────────────────────────────────────
 *
 * Decisión de Nicolás. "No hay atención hasta el 2 de enero" explica poco;
 * "estamos de vacaciones hasta el 2 de enero" cierra el tema y evita que el
 * paciente vuelva a escribir mañana a ver si ahora sí. Es un campo opcional, y
 * cuando está vacío el mensaje sale sin motivo — así que una clínica que no
 * quiere explicar por qué cierra, no explica.
 *
 * Como lo lee un paciente, el texto se recorta y se limpia al guardarlo: ver
 * `MOTIVO_MAXIMO`.
 *
 * ── Las fechas son strings "YYYY-MM-DD", a propósito ───────────────────────
 *
 * Nada de `Date`. Un feriado no es un instante: el 25 de diciembre en la zona
 * de la clínica es el 25 de diciembre, y en cuanto esto se convierte a `Date`
 * aparece el mismo error que ya nos mordió en los paneles —`new Date("2026-12-25")`
 * es medianoche UTC, que en Argentina es el 24 a las 21—. Comparar strings
 * ordenables evita el problema entero en vez de recordarlo cada vez. Ver
 * `lib/utils/date-utils.ts`.
 */

import { getRedisClient } from "./redis"

const PREFIJO = "human_support_excepciones:"
/** Un año, igual que la grilla: son datos de operación, no un registro contable. */
const TTL_SEGUNDOS = 365 * 24 * 60 * 60

/** Lo ve un paciente en WhatsApp: una línea, no un descargo. */
export const MOTIVO_MAXIMO = 80

export interface ExcepcionDeAtencion {
  /** "YYYY-MM-DD" */
  desde: string
  /** "YYYY-MM-DD". Igual a `desde` cuando es un día suelto. */
  hasta: string
  /**
   * Lo que se le dice al paciente: "feriado", "vacaciones de enero". Opcional:
   * vacío = no se le dice el motivo, sólo que hoy no hay atención.
   */
  motivo?: string
}

const ES_FECHA = /^\d{4}-\d{2}-\d{2}$/

/** El día de hoy en la zona de la clínica, como "YYYY-MM-DD". */
export function hoyEnLaZona(timezone = "America/Argentina/Buenos_Aires"): string {
  // "en-CA" da YYYY-MM-DD directo, que es justo el formato que se compara.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date())
}

/**
 * Deja la lista en una forma que se puede comparar y mostrar sin sorpresas.
 *
 * Descarta lo que no es una fecha, da vuelta los rangos escritos al revés,
 * ordena por fecha y FUSIONA los que se tocan. La fusión importa: sin ella, la
 * clínica que marca el 25 de diciembre y además carga "del 24 al 26" termina
 * con dos excepciones para el mismo día, y al borrar una sigue sin atender.
 *
 * Al fusionar se conserva el primer motivo que haya: es el de la excepción que
 * empieza antes, que es la que el paciente va a ver primero.
 */
export function normalizarExcepciones(crudas: unknown): ExcepcionDeAtencion[] {
  if (!Array.isArray(crudas)) return []

  const limpias: ExcepcionDeAtencion[] = []
  for (const cruda of crudas) {
    const desde = String((cruda as any)?.desde ?? "").trim()
    const hastaCrudo = String((cruda as any)?.hasta ?? "").trim() || desde
    if (!ES_FECHA.test(desde) || !ES_FECHA.test(hastaCrudo)) continue

    // Escrito al revés: se da vuelta en vez de descartarlo. Quien puso el 15 y
    // el 1 quiso decir del 1 al 15, y rechazarlo sería perderle la carga.
    const [a, b] = desde <= hastaCrudo ? [desde, hastaCrudo] : [hastaCrudo, desde]

    const motivo = String((cruda as any)?.motivo ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, MOTIVO_MAXIMO)

    limpias.push({ desde: a, hasta: b, ...(motivo ? { motivo } : {}) })
  }

  limpias.sort((x, y) => x.desde.localeCompare(y.desde) || x.hasta.localeCompare(y.hasta))

  const fusionadas: ExcepcionDeAtencion[] = []
  for (const actual of limpias) {
    const previa = fusionadas[fusionadas.length - 1]
    // Se fusionan las que se solapan, no las que se tocan de punta: "del 1 al
    // 5" y "del 6 al 10" pueden tener motivos distintos —vacaciones y feriado—
    // y juntarlas perdería uno de los dos.
    if (previa && actual.desde <= previa.hasta) {
      if (actual.hasta > previa.hasta) previa.hasta = actual.hasta
      if (!previa.motivo && actual.motivo) previa.motivo = actual.motivo
      continue
    }
    fusionadas.push({ ...actual })
  }

  return fusionadas
}

/** La excepción que cubre esa fecha, o `null`. */
export function excepcionQueCubre(
  excepciones: ExcepcionDeAtencion[],
  fechaISO: string,
): ExcepcionDeAtencion | null {
  if (!ES_FECHA.test(fechaISO)) return null
  return excepciones.find((e) => e.desde <= fechaISO && fechaISO <= e.hasta) || null
}

// ─── Redis ──────────────────────────────────────────────────────────────────

export async function getExcepcionesDeAtencion(configId: string): Promise<ExcepcionDeAtencion[]> {
  const redis = getRedisClient()
  if (!redis) return []

  try {
    const crudo = await redis.get(`${PREFIJO}${configId}`)
    if (!crudo) return []
    // Upstash deserializa solo lo que parece JSON: puede venir objeto o string.
    return normalizarExcepciones(typeof crudo === "string" ? JSON.parse(crudo) : crudo)
  } catch (error) {
    // Sin esto la atención humana se caería entera por no poder leer una lista
    // de feriados. Una excepción que no se aplica es mucho menos grave que un
    // canal que deja de funcionar.
    console.error(`[ATENCION_HUMANA] No se pudieron leer las excepciones de ${configId}:`, error)
    return []
  }
}

export async function setExcepcionesDeAtencion(
  configId: string,
  excepciones: ExcepcionDeAtencion[],
): Promise<ExcepcionDeAtencion[]> {
  const redis = getRedisClient()
  if (!redis) throw new Error("Redis no está disponible")

  const normalizadas = normalizarExcepciones(excepciones)
  await redis.set(`${PREFIJO}${configId}`, JSON.stringify(normalizadas))
  await redis.expire(`${PREFIJO}${configId}`, TTL_SEGUNDOS)
  return normalizadas
}

// ─── Para mostrar ───────────────────────────────────────────────────────────

const MESES = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
]

/** "2027-01-15" → "15 de enero". Sin `Date`, por lo dicho arriba. */
export function fechaLegible(fechaISO: string, conAnio = false): string {
  if (!ES_FECHA.test(fechaISO)) return fechaISO
  const [anio, mes, dia] = fechaISO.split("-")
  const texto = `${Number(dia)} de ${MESES[Number(mes) - 1] ?? mes}`
  return conAnio ? `${texto} de ${anio}` : texto
}

/**
 * Cómo se nombra un período en un mensaje: "el 25 de diciembre" o "del 1 al 15
 * de enero".
 */
export function periodoLegible(excepcion: ExcepcionDeAtencion): string {
  if (excepcion.desde === excepcion.hasta) return `el ${fechaLegible(excepcion.desde)}`
  return `del ${fechaLegible(excepcion.desde)} al ${fechaLegible(excepcion.hasta)}`
}
