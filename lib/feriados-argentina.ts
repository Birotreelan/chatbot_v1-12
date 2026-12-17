/**
 * Los feriados nacionales argentinos, para proponérselos a cada clínica
 * (17/12/2026).
 *
 * ── Para qué está esto ─────────────────────────────────────────────────────
 *
 * El panel deja cargar los días en que no hay atención humana. Los feriados
 * nacionales son los mismos para las veinte clínicas y cambian todos los años,
 * así que pedirle a cada una que los escriba a mano es hacerle veinte veces el
 * mismo trabajo y garantizar que alguna se olvide del 2 de abril.
 *
 * ── Se PROPONEN, no se aplican ─────────────────────────────────────────────
 *
 * Decisión de Nicolás, y es la correcta: varias clínicas atienden algunos
 * feriados. Si el sistema cerrara la atención por su cuenta, el primer feriado
 * que una clínica trabaja se le caería el canal sin que nadie lo haya pedido, y
 * el que recibe la queja no es el que escribió esta lista.
 *
 * Entonces acá sólo hay un catálogo. Cada clínica marca cuáles son suyos y eso
 * queda guardado como una excepción más, igual que si la hubiera escrito a
 * mano. Después de marcarlo, el sistema no distingue entre un feriado y las
 * vacaciones de enero: son dos días sin atención.
 *
 * ── Qué es seguro y qué no (Ley 27.399) ────────────────────────────────────
 *
 * La ley parte los feriados en dos. Los INAMOVIBLES se cumplen en su fecha
 * siempre, y ningún decreto los mueve: ésos se pueden escribir con años de
 * anticipación. Los TRASLADABLES se corren al lunes según el artículo 6 —si
 * caen martes o miércoles, al lunes anterior; si caen jueves o viernes, al
 * lunes siguiente— y desde el Decreto 614/2025 la Jefatura de Gabinete puede
 * además mover los que caen en fin de semana.
 *
 * Por eso cada fecha dice si está confirmada. Al 17/12/2026 el decreto de 2027
 * todavía no salió: las fechas trasladables de ese año son las que marca la
 * regla de la ley, pero podrían moverse. Mostrarlas sin aclararlo sería hacer
 * pasar un cálculo por un dato oficial, y una clínica que cierra el día
 * equivocado pierde un día de atención real.
 *
 * ── Lo que NO está ─────────────────────────────────────────────────────────
 *
 * Los días no laborables con fines turísticos (hasta tres por año, artículo 7).
 * Para 2027 no hay resolución todavía. Y el Jueves Santo, que es "día no
 * laborable": ahí el empleador decide si trabaja, así que no es nuestro para
 * decidirlo — la clínica que cierra ese día lo carga como cualquier otro.
 *
 * Tampoco están los feriados provinciales ni los religiosos de comunidades
 * particulares: la misma razón, los decide cada clínica.
 *
 * ── Mantenimiento ──────────────────────────────────────────────────────────
 *
 * Una vez al año hay que agregar el año que viene, y cuando salga el decreto,
 * confirmar las fechas trasladables. La lista está escrita a mano, con la
 * fuente al lado, en vez de calcularse: el algoritmo de la ley tiene
 * excepciones —Carnaval y Viernes Santo dependen de la Pascua, y el decreto
 * puede apartarse— y un calendario que se calcula solo se equivoca solo.
 */

export interface FeriadoNacional {
  /** "YYYY-MM-DD" */
  fecha: string
  nombre: string
  /**
   * `false` cuando la fecha sale de aplicar la regla de la ley y todavía no la
   * confirmó el decreto del año. Se muestra igual, avisando.
   */
  confirmado: boolean
  /** Por qué no está confirmada, cuando corresponde. */
  nota?: string
}

/**
 * Lo que queda de 2026.
 *
 * Los anteriores no se cargan: una lista de fechas pasadas sólo sirve para
 * llenar la pantalla de casillas que no se pueden tocar.
 */
const FERIADOS_2026: FeriadoNacional[] = [
  { fecha: "2026-12-25", nombre: "Navidad", confirmado: true },
]

/**
 * 2027, según la Ley 27.399. Fuente: calendarioargentino.com, cotejado con la
 * enumeración de la ley.
 *
 * Los cuatro trasladables llevan `confirmado: false` porque al 17/12/2026 el
 * decreto del año no estaba publicado.
 */
const FERIADOS_2027: FeriadoNacional[] = [
  { fecha: "2027-01-01", nombre: "Año Nuevo", confirmado: true },
  { fecha: "2027-02-08", nombre: "Carnaval", confirmado: true },
  { fecha: "2027-02-09", nombre: "Carnaval", confirmado: true },
  {
    fecha: "2027-03-24",
    nombre: "Día Nacional de la Memoria por la Verdad y la Justicia",
    confirmado: true,
  },
  { fecha: "2027-03-26", nombre: "Viernes Santo", confirmado: true },
  {
    fecha: "2027-04-02",
    nombre: "Día del Veterano y de los Caídos en la Guerra de Malvinas",
    confirmado: true,
  },
  { fecha: "2027-05-01", nombre: "Día del Trabajador", confirmado: true },
  { fecha: "2027-05-25", nombre: "Día de la Revolución de Mayo", confirmado: true },
  {
    fecha: "2027-06-20",
    nombre: "Paso a la Inmortalidad del Gral. Manuel Belgrano",
    confirmado: true,
  },
  {
    fecha: "2027-06-21",
    nombre: "Paso a la Inmortalidad del Gral. Martín Miguel de Güemes",
    confirmado: false,
    nota: "Trasladado del 17/6 al lunes por la regla de la ley. Falta el decreto.",
  },
  { fecha: "2027-07-09", nombre: "Día de la Independencia", confirmado: true },
  {
    fecha: "2027-08-16",
    nombre: "Paso a la Inmortalidad del Gral. José de San Martín",
    confirmado: false,
    nota: "Trasladado del 17/8 al lunes por la regla de la ley. Falta el decreto.",
  },
  {
    fecha: "2027-10-11",
    nombre: "Día del Respeto a la Diversidad Cultural",
    confirmado: false,
    nota: "Trasladado del 12/10 al lunes por la regla de la ley. Falta el decreto.",
  },
  {
    fecha: "2027-11-20",
    nombre: "Día de la Soberanía Nacional",
    confirmado: false,
    nota: "Cae sábado. La Jefatura de Gabinete puede moverlo al viernes 19 o al lunes 22.",
  },
  { fecha: "2027-12-08", nombre: "Inmaculada Concepción de María", confirmado: true },
  { fecha: "2027-12-25", nombre: "Navidad", confirmado: true },
]

const POR_ANIO: Record<number, FeriadoNacional[]> = {
  2026: FERIADOS_2026,
  2027: FERIADOS_2027,
}

/** El último año cargado. El panel lo usa para avisar cuándo se queda corto. */
export const ULTIMO_ANIO_CON_FERIADOS = Math.max(...Object.keys(POR_ANIO).map(Number))

/**
 * Los feriados de un año. Vacío si ese año no está cargado — y vacío es la
 * respuesta correcta: inventar fechas sería peor que no tenerlas.
 */
export function feriadosNacionales(anio: number): FeriadoNacional[] {
  return POR_ANIO[anio] || []
}

/**
 * Los feriados que todavía no pasaron, desde `desdeISO` en adelante.
 *
 * Es lo que se le ofrece a la clínica: marcar que no atiende un feriado que ya
 * pasó no cambia nada, y la casilla sólo ocupa lugar.
 */
export function feriadosDesde(desdeISO: string, anios = 2): FeriadoNacional[] {
  const anioInicial = Number(String(desdeISO).slice(0, 4))
  if (!Number.isFinite(anioInicial)) return []

  const todos: FeriadoNacional[] = []
  for (let i = 0; i < anios; i++) todos.push(...feriadosNacionales(anioInicial + i))

  return todos.filter((f) => f.fecha >= desdeISO).sort((a, b) => a.fecha.localeCompare(b.fecha))
}
