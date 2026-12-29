
// Person of Interest's Machine UI - Panel Component
export default function Panel() {

    return (<div className="border rounded border-white/70 inline-block pb-2">
        <div className="uppercase text-yellow-300 px-2 py-1">
            Searching for ADMIN...
        </div>
        <div className="bg-white/80 px-2 py-0.5 text-xs text-black">
            NSA HEADQUARTERS
        </div>
        <div className="text-white uppercase px-2 py-1">
            <p>WIRELESS MODEM FOUND ON NIPRNET HARDLINE</p>
            <p>ID VERIFED</p>
            <p className="text-green-400">WIFI NETWORK ETABLISHED</p>
        </div>
    </div>);
}