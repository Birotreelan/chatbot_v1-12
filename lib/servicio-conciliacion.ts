/**
 * La conciliación entre lo que computamos y lo que cobró la tarjeta
 * (30/10/2026, corregida el 7/12/2026).
 *
 * ── Por qué no es una comparación mes a mes ────────────────────────────────
 *
 * Porque los períodos no coinciden y no pueden coincidir. Nuestro panel cuenta
 * mensajes de un mes calendario; la tarjeta cierra en fechas móviles —27-Ago,
 * 01-Oct, 29-Oct— y encima Meta cobra por umbral, así que un cargo del 1-Oct
 * puede ser consumo de septiembre. Cualquier comparación mes contra mes va a
 * dar una diferencia, siempre.
 *
 * ── El saldo NO se arrastra ────────────────────────────────────────────────
 *
 * Hasta el 7/12 esto se llevaba como cuenta corriente: cada mes sumaba lo
 * computado, restaba lo imputado, y el saldo seguía de largo. Daba oct 594,04
 * → nov 895,81 → dic 1.226,64, un número que crecía todos los meses.
 *
 * Está mal, y lo señaló Nicolás: cada resumen salda su período. Cuando llega el
 * resumen del 26/11, lo que había quedado abierto del resumen anterior ya entró
 * ahí dentro —el período de la tarjeta es continuo, no se saltea días—. Sumar
 * la diferencia de octubre a la de noviembre cuenta dos veces el mismo
 * desfasaje: el de octubre no es plata pendiente, es el recorte de dos días que
 * el resumen del 29/10 no alcanzó a cubrir y que el siguiente ya cobró.
 *
 * Queda UN saldo vivo: el del último resumen cargado. Los meses anteriores
 * están saldados y los posteriores todavía no tienen con qué compararse, así
 * que se muestran aparte como sin conciliar en vez de engordar el saldo.
 *
 * ── Se concilia el cargo NETO de Meta, no el costo con impuestos ───────────
 *
 * Esto es lo que hace que cierre. Los impuestos del resumen se calculan sobre
 * una base en pesos al dólar del banco, que nunca va a ser nuestro dólar del
 * mes: si intentáramos cuadrar el número con impuestos, la diferencia sería
 * permanente y por el tipo de cambio, no por los mensajes.
 *
 * Dólares contra dólares sobre el cargo de Meta, en cambio, son dos veces el
 * mismo número: los US$ 0,026 por mensaje que computamos contra los US$ que
 * Meta efectivamente cobró. Los impuestos se toman del resumen como lo que
 * fueron, no como un porcentaje estimado.
 *
 * ── Desde cuándo ───────────────────────────────────────────────────────────
 *
 * Desde el primer período con el costo discriminado (octubre 2026). Antes de
 * eso el costo era un único 0,0318 que no separa el cargo de Meta de sus
 * impuestos, así que no hay con qué conciliar: no existe el dato.
 */

import { COSTO_DESGLOSADO_DESDE, costoPorMensaje } from "./servicio-costos"
import type { ResumenGuardado } from "./servicio-tarjeta"

/** Los mensajes con cargo de un mes. `null` = no se sabe (mes sin cerrar). */
export interface MesComputado {
  periodo: string
  mensajesConCargo: number | null
}

export interface FilaDeConciliacion {
  periodo: string
  mensajesConCargo: number | null
  /** Lo que, según nosotros, Meta tendría que haber cobrado por esos mensajes. */
  computadoUSD: number | null
  /** Lo que la tarjeta cobró de Meta en los resúmenes imputados a este mes. */
  imputadoUSD: number
  /** Los cierres de los resúmenes imputados acá. */
  resumenes: string[]
  /** Costo fijo del mes: lo que no es Meta, con sus impuestos. */
  cargosFijosUSD: number
  /**
   * Los impuestos del mes en PESOS, que es la moneda en la que se pagan
   * (2/11/2026).
   *
   * Son los que efectivamente hay que pagar: IVA RG 4240 + sellos. La
   * percepción RG 5617 del 30 % NO está acá, y no porque se reste después sino
   * porque nunca entró — el resumen la marca `computa: false` al cargarse, ya
   * que la tarjeta la debita y la acredita entera en el período siguiente.
   * Ver lib/tarjeta-resumen.ts.
   *
   * Sale de los resúmenes imputados a este mes, al dólar de cada resumen: es
   * el importe que figura en el comprobante, no una conversión nuestra.
   */
  impuestosARS: number
  /**
   * La diferencia de ESTE mes: computado − imputado. No arrastra nada.
   *
   * Positiva = computamos mensajes que el resumen de ese mes no alcanzó a
   * cobrar. Negativa = el resumen cobró más, porque abarcó consumo anterior.
   *
   * `null` cuando el mes no sabe cuántos mensajes tuvo.
   */
  diferenciaUSD: number | null
  /**
   * Es el saldo vivo: el mes del último resumen cargado.
   *
   * Hay exactamente una fila con esto en `true` mientras haya un resumen. Las
   * anteriores están saldadas por los resúmenes que vinieron después.
   */
  esElSaldoVigente: boolean
  /**
   * Posterior al último resumen: computado pero todavía sin nada que lo cobre.
   *
   * No es saldo. Es consumo que ningún resumen vio todavía, y mezclarlo con el
   * saldo fue justamente lo que hacía crecer el número todos los meses.
   */
  sinConciliar: boolean
}

export interface Conciliacion {
  desde: string
  filas: FilaDeConciliacion[]
  computadoAcumuladoUSD: number
  imputadoAcumuladoUSD: number
  /**
   * El único saldo vivo: la diferencia del mes del último resumen cargado.
   *
   * `null` si no hay ningún resumen, o si ese mes no sabe sus mensajes.
   */
  saldoUSD: number | null
  /** De qué mes es ese saldo, "YYYY-MM". `null` si no hay resúmenes. */
  saldoDelPeriodo: string | null
  /**
   * Lo computado después del último resumen, que todavía no se puede conciliar.
   *
   * `null` si alguno de esos meses no sabe sus mensajes.
   */
  sinConciliarUSD: number | null
  /** Meses que no saben sus mensajes. */
  mesesSinDato: string[]
  /** Resúmenes imputados a meses que no están en la lista. */
  resumenesFueraDeRango: string[]
}

/**
 * Arma la cuenta corriente.
 *
 * Es una función pura: recibe los meses computados y los resúmenes, y devuelve
 * la cuenta. No consulta nada — así se puede simular, y así el endpoint decide
 * de dónde sale cada mes (de los cierres guardados, o del número que está en
 * pantalla para el mes en curso).
 */
export function conciliar(
  meses: MesComputado[],
  resumenes: ResumenGuardado[],
  desde: string = COSTO_DESGLOSADO_DESDE,
): Conciliacion {
  const enRango = meses
    .filter((m) => /^\d{4}-\d{2}$/.test(m.periodo) && m.periodo >= desde)
    .sort((a, b) => a.periodo.localeCompare(b.periodo))

  const periodos = new Set(enRango.map((m) => m.periodo))
  const resumenesFueraDeRango = resumenes
    .filter((r) => !periodos.has(r.periodoImputado))
    .map((r) => r.cierre)

  const filas: FilaDeConciliacion[] = []
  const mesesSinDato: string[] = []
  let computadoAcumuladoUSD = 0
  let imputadoAcumuladoUSD = 0

  for (const mes of enRango) {
    const delMes = resumenes.filter((r) => r.periodoImputado === mes.periodo)
    const imputadoUSD = delMes.reduce((s, r) => s + (r.cargosDeMetaUSD || 0), 0)
    const cargosFijosUSD = delMes.reduce((s, r) => s + (r.cargosFijosUSD || 0), 0)
    const impuestosARS = delMes.reduce((s, r) => s + (r.impuestosARS || 0), 0)

    // El cargo neto de Meta de ESE período: si la composición cambia, cada mes
    // usa la suya. Multiplicar todo por el valor de hoy reescribiría el pasado.
    const metaUSD = costoPorMensaje(mes.periodo).metaUSD
    const computadoUSD = mes.mensajesConCargo === null ? null : mes.mensajesConCargo * metaUSD

    if (computadoUSD === null) mesesSinDato.push(mes.periodo)
    else computadoAcumuladoUSD += computadoUSD
    imputadoAcumuladoUSD += imputadoUSD

    filas.push({
      periodo: mes.periodo,
      mensajesConCargo: mes.mensajesConCargo,
      computadoUSD,
      imputadoUSD,
      resumenes: delMes.map((r) => r.cierre),
      cargosFijosUSD,
      impuestosARS,
      diferenciaUSD: computadoUSD === null ? null : computadoUSD - imputadoUSD,
      // Se completan abajo, cuando se sabe cuál fue el último mes con resumen.
      esElSaldoVigente: false,
      sinConciliar: false,
    })
  }

  /**
   * El último mes que tiene un resumen imputado.
   *
   * Se busca por posición y no por la fecha de cierre más nueva: el mes de
   * imputación se puede corregir a mano al cargar el resumen, así que lo que
   * manda es a qué mes quedó imputado, que es con lo que se compara.
   */
  let ultimoConResumen = -1
  filas.forEach((f, i) => {
    if (f.resumenes.length > 0) ultimoConResumen = i
  })

  let sinConciliarUSD: number | null = ultimoConResumen === -1 ? null : 0
  filas.forEach((f, i) => {
    if (i === ultimoConResumen) f.esElSaldoVigente = true
    if (ultimoConResumen !== -1 && i > ultimoConResumen) {
      f.sinConciliar = true
      if (f.computadoUSD === null) sinConciliarUSD = null
      else if (sinConciliarUSD !== null) sinConciliarUSD += f.computadoUSD
    }
  })

  const vigente = ultimoConResumen === -1 ? null : filas[ultimoConResumen]

  return {
    desde,
    filas,
    computadoAcumuladoUSD,
    imputadoAcumuladoUSD,
    saldoUSD: vigente ? vigente.diferenciaUSD : null,
    saldoDelPeriodo: vigente ? vigente.periodo : null,
    sinConciliarUSD,
    mesesSinDato,
    resumenesFueraDeRango,
  }
}
