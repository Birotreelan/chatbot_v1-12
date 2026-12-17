"use client"

/**
 * Los días en que la clínica no atiende conversaciones derivadas (17/12/2026).
 *
 * ── Qué resuelve ───────────────────────────────────────────────────────────
 *
 * La grilla de al lado dice "los martes de 9 a 18" y no sabe nada de feriados.
 * El 25 de diciembre el bot ofrecía hablar con una persona que no estaba: el
 * paciente esperaba y la conversación quedaba abierta hasta que alguien la
 * cerraba a mano al volver.
 *
 * ── Dos formas de cargar, una sola lista ───────────────────────────────────
 *
 * Arriba los feriados nacionales, para marcar; abajo la carga libre, para las
 * vacaciones y para lo que la lista no tenga. Las dos terminan en la MISMA
 * lista: marcar un feriado no crea otra clase de dato, agrega una excepción
 * igual a las que se escriben a mano. Si fueran dos listas habría que decidir
 * cuál gana cuando se pisan, y la respuesta correcta —ninguna, es el mismo
 * día— es la que sale sola de tener una.
 *
 * ── Los feriados se proponen, no se aplican ────────────────────────────────
 *
 * Varias clínicas atienden algunos feriados. Marcarlos por su cuenta sería
 * cerrarle el canal a alguien que no lo pidió. Ver lib/feriados-argentina.ts.
 *
 * ── Vive acá y no en components/support ────────────────────────────────────
 *
 * Porque lo usan los dos paneles —el normal y el de Proxmox—, que tienen su
 * propio `session-provider` y por eso duplican su `support-settings.tsx` entero.
 * Este componente no toca la sesión: recibe la lista y avisa los cambios, igual
 * que `ScheduleConfigurator`, que ya vive acá por lo mismo.
 */

import { useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import { CalendarOff, Plus, Trash2, Info } from "lucide-react"
import {
  MOTIVO_MAXIMO,
  fechaLegible,
  hoyEnLaZona,
  normalizarExcepciones,
  periodoLegible,
  type ExcepcionDeAtencion,
} from "@/lib/human-support-excepciones"
import { feriadosDesde, ULTIMO_ANIO_CON_FERIADOS } from "@/lib/feriados-argentina"

export function DiasSinAtencion({
  excepciones,
  onChange,
  timezone = "America/Argentina/Buenos_Aires",
}: {
  excepciones: ExcepcionDeAtencion[]
  onChange: (excepciones: ExcepcionDeAtencion[]) => void
  timezone?: string
}) {
  const [desde, setDesde] = useState("")
  const [hasta, setHasta] = useState("")
  const [motivo, setMotivo] = useState("")

  const hoy = useMemo(() => hoyEnLaZona(timezone), [timezone])
  const feriados = useMemo(() => feriadosDesde(hoy), [hoy])

  /**
   * Un feriado está marcado si algún período cubre esa fecha.
   *
   * Por cobertura y no por igualdad: la clínica que cargó "del 24 al 26 de
   * diciembre" ya tiene cubierta Navidad, y mostrar esa casilla vacía la
   * invitaría a cargarla dos veces.
   */
  const cubierto = (fecha: string) =>
    excepciones.some((e) => e.desde <= fecha && fecha <= e.hasta)

  const guardar = (lista: ExcepcionDeAtencion[]) => onChange(normalizarExcepciones(lista))

  const alternarFeriado = (fecha: string, nombre: string, marcar: boolean) => {
    if (marcar) {
      guardar([...excepciones, { desde: fecha, hasta: fecha, motivo: nombre }])
      return
    }
    // Al desmarcar sólo se van los períodos de ESE día. Un rango más largo que
    // lo incluye no se toca: la clínica lo cargó por otra razón y romperlo en
    // dos sin avisar sería decidir por ella.
    guardar(excepciones.filter((e) => !(e.desde === fecha && e.hasta === fecha)))
  }

  const agregar = () => {
    if (!desde) return
    guardar([...excepciones, { desde, hasta: hasta || desde, motivo: motivo.trim() }])
    setDesde("")
    setHasta("")
    setMotivo("")
  }

  const borrar = (indice: number) => guardar(excepciones.filter((_, i) => i !== indice))

  // Los que ya pasaron se muestran aparte y apagados: sirven para entender por
  // qué una semana no hubo atención, pero no son algo que haya que revisar.
  const vigentes = excepciones.filter((e) => e.hasta >= hoy)
  const pasados = excepciones.filter((e) => e.hasta < hoy)

  const anioDeHoy = Number(hoy.slice(0, 4))
  const faltanAnios = anioDeHoy >= ULTIMO_ANIO_CON_FERIADOS

  return (
    <div className="space-y-4">
      {/* ── Lo cargado ──────────────────────────────────────────────────── */}
      {vigentes.length === 0 && pasados.length === 0 ? (
        <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
          No hay días cargados: la atención sigue la grilla de horarios todos los días del año.
        </p>
      ) : (
        <ul className="space-y-1.5">
          {vigentes.map((e) => (
            <li
              key={`${e.desde}-${e.hasta}`}
              className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2"
            >
              <span className="min-w-0 text-xs">
                <span className="block font-medium capitalize">{periodoLegible(e)}</span>
                {e.motivo ? (
                  <span className="block text-muted-foreground">{e.motivo}</span>
                ) : (
                  <span className="block text-muted-foreground">Sin motivo: al paciente sólo se le dice que hoy no hay atención</span>
                )}
              </span>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 shrink-0 px-2"
                onClick={() => borrar(excepciones.indexOf(e))}
                title="Quitar este día"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </li>
          ))}
        </ul>
      )}

      {pasados.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer text-muted-foreground">
            Días que ya pasaron ({pasados.length})
          </summary>
          <ul className="mt-1.5 space-y-1">
            {pasados.map((e) => (
              <li
                key={`${e.desde}-${e.hasta}`}
                className="flex items-center justify-between gap-3 rounded border px-3 py-1.5 text-muted-foreground"
              >
                <span className="min-w-0">
                  {periodoLegible(e)}
                  {e.motivo ? ` — ${e.motivo}` : ""}
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 shrink-0 px-2"
                  onClick={() => borrar(excepciones.indexOf(e))}
                  title="Quitar"
                >
                  <Trash2 className="h-3 w-3" />
                </Button>
              </li>
            ))}
          </ul>
        </details>
      )}

      {/* ── Cargar uno ──────────────────────────────────────────────────── */}
      <div className="space-y-2 rounded-lg border bg-muted/30 p-3">
        <p className="text-xs font-medium">Agregar un día o un período</p>
        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1">
            <Label className="text-[11px] text-muted-foreground">Desde</Label>
            <Input
              type="date"
              value={desde}
              onChange={(e) => setDesde(e.target.value)}
              className="h-8 w-36 text-xs"
            />
          </div>
          <div className="space-y-1">
            {/* Vacío = un día solo. Decirlo acá evita la pregunta de si hay que
                repetir la fecha para cargar una jornada suelta. */}
            <Label className="text-[11px] text-muted-foreground">Hasta (opcional)</Label>
            <Input
              type="date"
              value={hasta}
              min={desde || undefined}
              onChange={(e) => setHasta(e.target.value)}
              className="h-8 w-36 text-xs"
            />
          </div>
          <div className="min-w-[10rem] flex-1 space-y-1">
            <Label className="text-[11px] text-muted-foreground">
              Motivo (opcional, lo ve el paciente)
            </Label>
            <Input
              value={motivo}
              maxLength={MOTIVO_MAXIMO}
              placeholder="vacaciones, feriado…"
              onChange={(e) => setMotivo(e.target.value)}
              className="h-8 text-xs"
            />
          </div>
          <Button size="sm" className="h-8 gap-1.5 px-3 text-xs" disabled={!desde} onClick={agregar}>
            <Plus className="h-3.5 w-3.5" />
            Agregar
          </Button>
        </div>
      </div>

      {/* ── Feriados nacionales ─────────────────────────────────────────── */}
      <div className="space-y-2">
        <div className="flex items-center gap-1.5">
          <CalendarOff className="h-3.5 w-3.5 text-muted-foreground" />
          <p className="text-sm font-medium">Feriados nacionales</p>
        </div>
        <p className="text-xs text-muted-foreground">
          Marcá los que tu clínica no atiende. No se aplican solos: hay clínicas que atienden
          algunos feriados.
        </p>

        {feriados.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            No hay feriados cargados para los próximos meses.
          </p>
        ) : (
          <ul className="grid gap-1 sm:grid-cols-2">
            {feriados.map((f) => (
              <li key={f.fecha} className="flex items-start gap-2 rounded border px-2.5 py-1.5">
                <Checkbox
                  id={`feriado-${f.fecha}`}
                  checked={cubierto(f.fecha)}
                  onCheckedChange={(v) => alternarFeriado(f.fecha, f.nombre, v === true)}
                  className="mt-0.5"
                />
                <Label htmlFor={`feriado-${f.fecha}`} className="min-w-0 cursor-pointer text-xs font-normal">
                  <span className="block font-medium">{fechaLegible(f.fecha, true)}</span>
                  <span className="block text-muted-foreground">{f.nombre}</span>
                  {/* Un feriado trasladable sin decreto es una fecha calculada,
                      no un dato oficial. Decirlo evita que la clínica cierre el
                      día equivocado y pierda una jornada de atención real. */}
                  {!f.confirmado && (
                    <span className="mt-0.5 flex items-start gap-1 text-[11px] text-amber-700">
                      <Info className="mt-px h-3 w-3 shrink-0" />
                      {f.nota || "Falta confirmación oficial"}
                    </span>
                  )}
                </Label>
              </li>
            ))}
          </ul>
        )}

        {faltanAnios && (
          <p className="rounded border border-amber-500/40 bg-amber-500/5 px-2 py-1.5 text-[11px] text-amber-900">
            Los feriados del año que viene todavía no están cargados. Mientras tanto se pueden
            agregar a mano acá arriba.
          </p>
        )}
      </div>
    </div>
  )
}
