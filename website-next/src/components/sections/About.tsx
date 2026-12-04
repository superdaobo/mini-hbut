import { ArrowUpRight, Github } from 'lucide-react';
import Reveal from '@/components/ui/Reveal';
import { ABOUT_INTRO, ABOUT_STORY, AI_CONTRIBUTORS, GITHUB_URL, TECH_STACK } from '@/content/home';

export default function About() {
  const [lede, ...rest] = ABOUT_STORY;

  return (
    <section
      id="about"
      aria-labelledby="about-title"
      data-nav-theme="dark"
      className="section-dark relative overflow-hidden border-t border-white/[0.08] bg-[#14181f] pt-28 pb-24 text-white md:pt-36 md:pb-32"
    >
      {/* Igloo 暗空微网格与体光氛围 */}
      <div aria-hidden="true" className="igloo-dot-grid pointer-events-none absolute inset-0 opacity-[0.12]" />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_60%_45%_at_78%_18%,rgba(128,147,255,0.08),transparent_70%)]"
      />

      <div className="studio-container relative">
        {/* 顶部章节索引线 */}
        <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-5 sm:gap-4">
          <span className="lusion-cross text-white/35" aria-hidden="true" />
          <span className="min-w-0 text-center font-mono text-[12.5px] leading-relaxed tracking-[0.12em] text-white/60 uppercase sm:text-[11.5px] sm:tracking-[0.18em] sm:text-white/45">
            CHAMBER 05 · ARCHITECTURAL SPEC &amp; ORIGIN
          </span>
          <span className="lusion-cross text-white/35" aria-hidden="true" />
        </div>

        <Reveal className="mt-14 md:mt-20">
          <p className="font-mono text-[12.5px] font-medium tracking-[0.14em] text-blue-300 uppercase sm:text-[11.5px]">
            {`////// ${ABOUT_INTRO.eyebrow}`}
          </p>
          <h2 id="about-title" className="display-xl mt-3 text-white">
            {ABOUT_INTRO.title}
          </h2>
        </Reveal>

        <div className="studio-grid mt-12 gap-y-12 md:mt-16">
          {/* 左列：项目自述（原文完整保留） */}
          <Reveal className="col-span-12 lg:col-span-7">
            <div className="space-y-6">
              {lede ? (
                <p className="max-w-[46ch] text-pretty text-[20px] font-normal leading-[1.65] text-white/95 md:text-[23px]">
                  {lede}
                </p>
              ) : null}
              {rest.map((para) => (
                <p
                  key={para.slice(0, 16)}
                  className="max-w-[58ch] text-pretty text-[16px] leading-[1.8] text-white/85"
                >
                  {para}
                </p>
              ))}
            </div>
          </Reveal>

          {/* 右列：技术栈 / 参与开发的 AI / Igloo 折角 GitHub 源码入口 */}
          <div className="col-span-12 space-y-10 lg:col-span-4 lg:col-start-9">
            <Reveal delay={60}>
              <h3 className="font-mono text-[13px] font-medium tracking-[0.12em] text-white/60 uppercase sm:text-[12px] sm:text-white/50">
                {'// 技术栈'}
              </h3>
              <ul className="mt-4 grid grid-cols-2 gap-3">
                {TECH_STACK.map((item) => (
                  <li
                    key={item.name}
                    className="igloo-void-card group relative rounded-[15px] bg-[#1b212c]/65 p-4 transition-colors duration-300 ease-[var(--ease-lusion)] hover:border-white/25 hover:bg-[#222a38]/80 sm:p-5"
                  >
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute top-2.5 right-2.5 size-2 border-t border-r border-white/25 transition-colors duration-300 group-hover:border-blue-300/80"
                    />
                    <p className="font-display text-[16px] font-semibold tracking-[-0.01em] text-white">{item.name}</p>
                    <p className="mt-1.5 text-[14.5px] leading-relaxed text-white/75 sm:text-[13.5px] sm:leading-snug sm:text-[#a4afc2]">
                      {item.desc}
                    </p>
                  </li>
                ))}
              </ul>
            </Reveal>

            <Reveal delay={120}>
              <h3 className="font-mono text-[13px] font-medium tracking-[0.1em] text-white/60 uppercase sm:text-[12px] sm:text-white/55">
                参与开发的 AI
              </h3>
              <dl className="mt-4 divide-y divide-white/[0.08] border-y border-white/[0.12]">
                {AI_CONTRIBUTORS.map((contributor) => (
                  <div key={contributor.role} className="flex items-baseline justify-between gap-4 py-3.5">
                    <dt className="shrink-0 text-[14.5px] text-white/70 sm:text-[13.5px] sm:text-[#9aa5b8]">
                      {contributor.role}
                    </dt>
                    <dd className="min-w-0 text-right font-mono text-[14.5px] text-white/95 sm:text-[13.5px]">
                      {contributor.model}
                    </dd>
                  </div>
                ))}
              </dl>
            </Reveal>

            <Reveal delay={180}>
              <a
                href={GITHUB_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="igloo-bracket-btn group min-h-[44px] px-5 py-3 text-[13.5px] tracking-[0.08em] text-white uppercase hover:bg-blue-500/25 sm:text-[12px]"
              >
                <Github size={16} strokeWidth={1.75} aria-hidden="true" />
                <span>在 GitHub 查看源码</span>
                <ArrowUpRight
                  size={16}
                  strokeWidth={1.85}
                  aria-hidden="true"
                  className="transition-transform duration-300 ease-[var(--ease-lusion)] group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                />
              </a>
            </Reveal>
          </div>
        </div>
      </div>
    </section>
  );
}
