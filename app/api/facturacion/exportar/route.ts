/**
 * El Excel de Facturación (7/12/2026).
 *
 *   POST /api/facturacion/exportar  →  el .xlsx
 *
 * ── Por qué es otra ruta y no un flag en la de Servicio ────────────────────
 *
 * Porque las dos pestañas no las mira la misma gente. Servicio exige
 * superadmin —muestra nuestro costo y nuestro margen— y Facturación la usa
 * quien factura, con `requireBillingAgentForApi`. Si una sola ruta sirviera
 * los dos archivos, el permiso tendría que decidirse por un campo del cuerpo
 * del pedido: el día que alguien agregue un camino nuevo, la verificación se
 * queda atrás sin que nada falle.
 *
 * Acá cada archivo tiene su puerta, y la puerta dice a qué pestaña pertenece.
 *
 * El armado es el mismo —lib/servicio-exportacion.ts— con `conDatosDeCobro`:
 * agrega Alias y CUIT y nada más.
 *
 * ── Por qué POST ───────────────────────────────────────────────────────────
 *
 * Las filas las manda el panel, ya calculadas: el archivo tiene que decir
 * exactamente lo que la persona vio. Un GET que recalculara del lado del
 * servidor sería una segunda respuesta a la misma pregunta, y el día que las
 * dos difieran nos enteraríamos por una factura mal emitida.
 */

import { NextResponse } from "next/server"
import { requireBillingAgentForApi } from "@/lib/auth"
import {
  construirPlanillaDeServicio,
  nombreDelArchivoDeFacturacion,
  type FilaExportable,
  type GrupoExportable,
} from "@/lib/servicio-exportacion"

export const dynamic = "force-dynamic"

function numeroONull(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function numero(v: unknown): number {
  return numeroONull(v) ?? 0
}

function texto(v: unknown, maximo: number): string {
  return String(v ?? "").slice(0, maximo)
}

/** Hasta cinco CUIT por clínica, de 20 caracteres. Más que eso es un error de carga. */
function listaDeCuit(v: unknown): string[] {
  if (!Array.isArray(v)) return []
  return v.slice(0, 5).map((c) => texto(c, 20))
}

export async function POST(request: Request) {
  const { session, error } = await requireBillingAgentForApi()
  if (!session) {
    return NextResponse.json({ error: error || "No autorizado" }, { status: 401 })
  }

  try {
    const body = await request.json().catch(() => null)

    const mes = body?.mes
    if (typeof mes !== "string" || !/^\d{4}-\d{2}$/.test(mes)) {
      return NextResponse.json({ error: "mes debe tener el formato YYYY-MM" }, { status: 400 })
    }

    const crudos = Array.isArray(body?.grupos) ? body.grupos : []
    const grupos: GrupoExportable[] = crudos.map((g: any) => ({
      titulo: texto(g?.titulo, 120),
      filas: (Array.isArray(g?.filas) ? g.filas : []).map(
        (f: any): FilaExportable => ({
          cliente: texto(f?.cliente, 200),
          alias: texto(f?.alias, 120),
          cuit: listaDeCuit(f?.cuit),
          recordatorios: numeroONull(f?.recordatorios),
          mensajesDeServicio: numeroONull(f?.mensajesDeServicio),
          interacciones: numero(f?.interacciones),
          valorUnitarioUSD: numero(f?.valorUnitarioUSD),
          valorTotalUSD: numero(f?.valorTotalUSD),
          valorTotalARS: numeroONull(f?.valorTotalARS),
        }),
      ),
    }))

    const conFilas = grupos.filter((g) => g.filas.length > 0)
    if (conFilas.length === 0) {
      return NextResponse.json(
        { error: "No hay filas para exportar en este período." },
        { status: 400 },
      )
    }

    const archivo = construirPlanillaDeServicio({
      mes,
      dolarVenta: numeroONull(body?.dolarVenta),
      grupos: conFilas,
      conDatosDeCobro: true,
    })

    const nombre = nombreDelArchivoDeFacturacion(mes)
    console.log(
      `[FACTURACION_EXPORTAR] ${nombre}: ${conFilas.length} grupos, ` +
        `${conFilas.reduce((s, g) => s + g.filas.length, 0)} clínicas, ${archivo.length} bytes`,
    )

    return new NextResponse(new Uint8Array(archivo), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Length": String(archivo.length),
        "Content-Disposition": `attachment; filename="${nombre}"`,
        "Cache-Control": "no-store",
      },
    })
  } catch (error) {
    console.error("[FACTURACION_EXPORTAR] Error armando la planilla:", error)
    return NextResponse.json({ error: "Error al generar el Excel" }, { status: 500 })
  }
}
