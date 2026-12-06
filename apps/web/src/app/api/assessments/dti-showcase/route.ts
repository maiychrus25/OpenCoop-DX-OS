// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import {
  AGRI_QD1567_SOLUTIONS,
  DTI_REFERENCE_METHOD_ID,
  Q2_FOUNDATION_ITEMS,
  Q3_AWARENESS_ITEMS,
} from '@/domain/dti/agri-qd1567-catalog'
import {
  DTI_METHODOLOGY_TRANSPARENCY_VI,
  SHOWCASE_ARCHETYPES,
  evaluateDtiHpdiShowcase,
  formatShowcaseCsv,
  type DtiShowcaseEvaluation,
  type DtiShowcaseInput,
  type ShowcaseArchetypeId,
} from '@/domain/dti/dti-topsis-hpdi-engine'
import { NotFoundError, UnprocessableError } from '@/domain/errors'
import type { HpdiFormulaResult, HpdiMiniResult, Rational } from '@/domain/hpdi/hpdi-mini'
import { PrismaHtxProfileRepository } from '@/infrastructure/db/farm/PrismaHtxProfileRepository'
import { jsonBody, requireRole } from '@/lib/api/route-helpers'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { isShowcaseModeEnabled } from '@/lib/flags/showcase-mode'

export const dynamic = 'force-dynamic'

const miniOptionSchema = z.union([z.literal(0), z.literal(10), z.literal(20), z.literal(30)])

const showcaseInputSchema = z
  .object({
    q2: z
      .object({
        'Q2.1': z.number().min(0).max(1),
        'Q2.2': z.number().min(0).max(4),
        'Q2.3': z.number().min(0).max(3),
        'Q2.4': z.number().min(0).max(4),
        'Q2.5': z.number().min(0).max(5),
        'Q2.6': z.number().min(0).max(4),
      })
      .strict(),
    q3: z
      .object({
        'Q3.1': z.number().min(0).max(4),
        'Q3.2': z.number().min(0).max(4),
        'Q3.3': z.number().min(0).max(4),
        'Q3.4': z.number().min(0).max(4),
      })
      .strict(),
    selectedSolutions: z.array(z.string()),
    dependencyMode: z.enum(['strict_prerequisite', 'static_catalog']),
    supp: z
      .object({
        P: z.union([z.null(), z.literal('0.33'), z.literal('0.66'), z.literal('1')]),
        D: z.enum(['0', '0.5', '1']),
        I: z.enum(['0', '0.33', '0.66', '1']),
      })
      .strict(),
    miniComparison: z
      .object({
        P: miniOptionSchema,
        D: miniOptionSchema,
        I: miniOptionSchema,
      })
      .strict()
      .optional(),
  })
  .strict()

const postBodySchema = z
  .object({
    archetypeId: z
      .enum(['tan_cuong_transition', 'tech_illusion_trap', 'starter_paper_coop', 'elite_diamond_dxos', 'custom'])
      .optional(),
    input: showcaseInputSchema.optional(),
  })
  .strict()

function assertShowcaseEnabled(): void {
  if (!isShowcaseModeEnabled()) {
    throw new NotFoundError('Showcase mode is disabled')
  }
}

function serializeRational(r: Rational): { numerator: string; denominator: string } {
  return { numerator: r.numerator.toString(), denominator: r.denominator.toString() }
}

function serializeFormula(res: HpdiFormulaResult) {
  return {
    ...res,
    tenths: {
      H: res.tenths.H.toString(),
      P: res.tenths.P.toString(),
      D: res.tenths.D.toString(),
      I: res.tenths.I.toString(),
    },
    raw: {
      P: serializeRational(res.raw.P),
      D: serializeRational(res.raw.D),
      I: serializeRational(res.raw.I),
    },
    radarRadiiExact: {
      H: serializeRational(res.radarRadiiExact.H),
      P: serializeRational(res.radarRadiiExact.P),
      D: serializeRational(res.radarRadiiExact.D),
      I: serializeRational(res.radarRadiiExact.I),
    },
  }
}

function serializeMini(mini: HpdiMiniResult | null) {
  if (!mini) return null
  return {
    ...mini,
    tenths: {
      H: mini.tenths.H.toString(),
      P: mini.tenths.P.toString(),
      D: mini.tenths.D.toString(),
      I: mini.tenths.I.toString(),
    },
  }
}

function serializeEvaluation(evaluation: DtiShowcaseEvaluation) {
  return {
    ...evaluation,
    hpdiFull: serializeFormula(evaluation.hpdiFull),
    hpdiMiniComparison: serializeMini(evaluation.hpdiMiniComparison),
  }
}

async function getShowcase() {
  assertShowcaseEnabled()
  const tenant = await requireTenant()
  requireRole(tenant, 'manager')

  let cooperativeName = tenant.htxCode
  let enabledPacks = tenant.enabledPacks ?? []
  try {
    const profile = await new PrismaHtxProfileRepository().findByCode(tenant.htxCode)
    if (profile?.name) cooperativeName = profile.name
    if (profile?.enabledPacks) enabledPacks = profile.enabledPacks
  } catch {
    // Showcase metadata degrades gracefully if HTX profile lookup is unavailable.
  }

  const evaluatedArchetypes = Object.fromEntries(
    Object.values(SHOWCASE_ARCHETYPES).map((archetype) => [
      archetype.id,
      {
        id: archetype.id,
        titleVi: archetype.titleVi,
        subtitleVi: archetype.subtitleVi,
        badgeVi: archetype.badgeVi,
        input: archetype.input,
        evaluation: serializeEvaluation(evaluateDtiHpdiShowcase(archetype.input, archetype.vitality)),
      },
    ]),
  )

  return NextResponse.json({
    data: {
      methodId: DTI_REFERENCE_METHOD_ID,
      methodologyNoteVi: DTI_METHODOLOGY_TRANSPARENCY_VI,
      cooperative: {
        htxCode: tenant.htxCode,
        name: cooperativeName,
        enabledPacks,
      },
      catalog: {
        q2: Q2_FOUNDATION_ITEMS,
        q3: Q3_AWARENESS_ITEMS,
        solutions: AGRI_QD1567_SOLUTIONS,
      },
      archetypes: evaluatedArchetypes,
    },
  })
}

async function postShowcase(request: Request) {
  assertShowcaseEnabled()
  const tenant = await requireTenant()
  requireRole(tenant, 'manager')

  const parsed = postBodySchema.parse(await jsonBody(request))
  const archetypeKey: ShowcaseArchetypeId =
    parsed.archetypeId && parsed.archetypeId !== 'custom' ? parsed.archetypeId : 'tan_cuong_transition'
  const archetype = SHOWCASE_ARCHETYPES[archetypeKey]
  const effectiveInput: DtiShowcaseInput = parsed.input ?? archetype.input

  let evaluation: DtiShowcaseEvaluation
  try {
    evaluation = evaluateDtiHpdiShowcase(effectiveInput, archetype.vitality)
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid DTI showcase input'
    throw new UnprocessableError('INVALID_DTI_SHOWCASE_INPUT', message)
  }

  const url = new URL(request.url)
  if (url.searchParams.get('format') === 'csv') {
    const csv = formatShowcaseCsv(parsed.archetypeId ?? archetypeKey, evaluation)
    return new NextResponse(csv, {
      status: 200,
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': `attachment; filename="dti-hpdi-showcase-${archetypeKey}.csv"`,
      },
    })
  }

  return NextResponse.json({
    data: {
      archetypeId: parsed.archetypeId ?? archetypeKey,
      evaluation: serializeEvaluation(evaluation),
    },
  })
}

export const GET = withErrorHandler(getShowcase)
export const POST = withErrorHandler(postShowcase)
