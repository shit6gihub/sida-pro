import type { ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { buttonVariants } from '@sida/base-ui/components/ui/button'
import { WORKBENCH_PHASES, isoTradeDate, workbenchHome } from '@/lib/session-workbench'

export default function WorkbenchDestination({ children }: { children: ReactNode }) {
  const [params] = useSearchParams()
  const phase = WORKBENCH_PHASES.find(item => item.key === params.get('workbenchStage'))
  const date = isoTradeDate(params.get('workbenchDate'))
  if (!phase) return children

  return <>
    <div className="page-container">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-s2 px-2 py-1 text-[12px] text-muted-foreground">
        <Link to={workbenchHome(phase.key)} className={buttonVariants({ variant: 'ghost', className: 'min-h-11' })}>
          <ArrowLeft aria-hidden="true" className="size-4" />返回{phase.label}工作台
        </Link>
        {date && <span>研究交易日 {date} · 行情时点以本页标注为准</span>}
      </div>
    </div>
    {children}
  </>
}
