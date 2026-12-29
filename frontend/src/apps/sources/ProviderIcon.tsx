import { SiGoogle, SiShopify, SiPrestashop, SiSlack, SiGithub, SiPostgresql, SiMysql, SiAmazonwebservices } from 'react-icons/si';
import { HiOutlineBolt, HiOutlineEnvelope, HiOutlineFolderArrowDown } from 'react-icons/hi2';
import { IoMdGitBranch } from 'react-icons/io';
import type { ProviderId } from './model';

const icons = { postgres: SiPostgresql, mysql: SiMysql, google: SiGoogle, mail: HiOutlineEnvelope, shopify: SiShopify, prestashop: SiPrestashop, slack: SiSlack, github: SiGithub, s3: SiAmazonwebservices, webhook: HiOutlineBolt, 'git-source': IoMdGitBranch, ftp: HiOutlineFolderArrowDown, sftp: HiOutlineFolderArrowDown, ftps: HiOutlineFolderArrowDown };
const colors: Record<ProviderId, string> = {
  postgres: 'bg-sky-400/10 text-sky-300', mysql: 'bg-orange-400/10 text-orange-300',
  google: 'bg-blue-400/10 text-blue-300', mail: 'bg-sky-400/10 text-sky-300', shopify: 'bg-lime-400/10 text-lime-300',
  prestashop: 'bg-cyan-400/10 text-cyan-300',
  slack: 'bg-fuchsia-400/10 text-fuchsia-300', github: 'bg-white/10 text-white',
  s3: 'bg-amber-400/10 text-amber-300', webhook: 'bg-violet-400/10 text-violet-300',
  'git-source': 'bg-orange-400/10 text-orange-300', ftp: 'bg-cyan-400/10 text-cyan-300',
  sftp: 'bg-cyan-400/10 text-cyan-300', ftps: 'bg-cyan-400/10 text-cyan-300',
};
export default function ProviderIcon({ id, small = false }: { id: ProviderId; small?: boolean }) {
  const Icon = icons[id];
  return <span aria-hidden="true" className={`inline-flex shrink-0 items-center justify-center rounded-xl border border-white/10 ${small ? 'h-9 w-9' : 'h-12 w-12'} ${colors[id]}`}>
    <Icon className={small ? 'h-4 w-4' : 'h-6 w-6'} />
  </span>;
}
