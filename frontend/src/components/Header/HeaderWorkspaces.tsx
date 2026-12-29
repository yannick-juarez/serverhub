import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { HiOutlineSquaresPlus, HiOutlineCog6Tooth } from 'react-icons/hi2';
import { PiCheckSquareOffsetLight, PiBracketsSquareThin } from 'react-icons/pi';

import { useEnvironments } from '../../core/environments/context';
import EnvironmentMark from '../../core/environments/EnvironmentMark';
import { EnvironmentSetupDialog } from '../../core/environments/EnvironmentSetup';
import ScrollArea from '../../ui/ScrollArea';

/** Top bar environment switcher. */
const HeaderWorkspaces = () => {
    const { environments, active, switchEnvironment } = useEnvironments();
    const [open, setOpen] = useState(false);
    const [creating, setCreating] = useState(false);

    useEffect(() => {
        const handlePointerDown = (event: PointerEvent) => {
            const menu = document.getElementById('header-workspaces-menu');
            if (menu && !menu.contains(event.target as Node)) {
                setOpen(false);
            }
        };

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                setOpen(false);
            }
        };

        window.addEventListener('pointerdown', handlePointerDown);
        window.addEventListener('keydown', handleKeyDown);
        return () => {
            window.removeEventListener('pointerdown', handlePointerDown);
            window.removeEventListener('keydown', handleKeyDown);
        };
    }, []);

    return (
        <div id="header-workspaces-menu" className="relative">
            <button
                type="button"
                title="Environnement actif"
                className="z-50 flex items-center px-3 py-1 font-sans text-xs font-bold text-white hover:bg-white/10"
                onClick={() => setOpen((value) => !value)}
            >
                <span className="flex items-center gap-2">
                    <EnvironmentMark environment={active} />
                    <span className="text-xs">{active?.name || 'Environnement'}</span>
                </span>
            </button>
            {open ? (
                <div className="absolute right-0 top-full z-[999] mt-1 w-64 origin-top-right rounded-lg border border-white/10 bg-zinc-950 pb-2 pt-1 text-white shadow-xl focus:outline-none">
                    <span className="mt-2 inline-block px-3 text-xs font-bold">Environnements</span>

                    <div className="mx-2 my-1 h-px bg-white/10" />

                    <ScrollArea label="Environnements" className="max-h-72">
                        {environments.map((environment, idx) => {
                            const isSelected = active?.id === environment.id;
                            return (
                                <div key={environment.id}>
                                    {idx > 0 && <div className="mx-2 my-0.5 h-px bg-white/10" />}
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setOpen(false);
                                            switchEnvironment(environment.id);
                                        }}
                                        className="group flex w-full items-center justify-between px-3 py-1 font-sans text-sm hover:bg-white/5"
                                    >
                                        <span className="flex min-w-0 items-center">
                                            <EnvironmentMark environment={environment} className="mr-2" />
                                            <span className="truncate font-semibold">{environment.name}</span>
                                            {environment.role === 'admin' ? (
                                                <span className="ml-2 shrink-0 text-[10px] uppercase text-white/40">admin</span>
                                            ) : null}
                                        </span>
                                        {isSelected ? (
                                            <PiCheckSquareOffsetLight className="mr-2 h-4 w-4 shrink-0 text-green-500" />
                                        ) : (
                                            <PiBracketsSquareThin className="mr-2 h-4 w-4 shrink-0 text-gray-400" />
                                        )}
                                    </button>
                                </div>
                            );
                        })}
                    </ScrollArea>

                    <div className="my-1 h-px bg-white/5" />

                    <button
                        type="button"
                        onClick={() => {
                            setOpen(false);
                            setCreating(true);
                        }}
                        className="group flex w-full items-center px-3 py-1 font-sans text-sm hover:bg-white/5"
                    >
                        <HiOutlineSquaresPlus className="mr-2 h-4 w-4 font-thin text-gray-300" />
                        Créer un environnement
                    </button>
                    <Link
                        to="/settings/environment"
                        onClick={() => setOpen(false)}
                        className="group flex w-full items-center px-3 py-1 font-sans text-sm hover:bg-white/5"
                    >
                        <HiOutlineCog6Tooth className="mr-2 h-4 w-4 font-thin text-gray-300" />
                        Gérer l'environnement actif
                    </Link>
                </div>
            ) : null}
            {creating ? <EnvironmentSetupDialog onClose={() => setCreating(false)} /> : null}
        </div>
    );
};

export default HeaderWorkspaces;
