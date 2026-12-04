import SmoothScroll from '@/components/SmoothScroll';
import IglooPreloader from '@/components/igloo/IglooPreloader';
import IglooExperience from '@/components/igloo/IglooExperience';
import Download from '@/components/sections/Download';
import About from '@/components/sections/About';
import Footer from '@/components/layout/Footer';

export default function HomePage() {
  return (
    <SmoothScroll>
      <IglooPreloader />
      <IglooExperience
        tailSections={
          <>
            <Download />
            <About />
            <Footer theme="igloo" />
          </>
        }
      />
    </SmoothScroll>
  );
}
