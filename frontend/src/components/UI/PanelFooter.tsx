export default function PanelFooter({ footer = 'CONTENT ID: [CONCLUSION]\nASSIGNMENT [3]' }: { footer?: string }) {
    if (!footer) return null;

    return (
        <div className="text-white text-[10px] px-1.5 line-height" style={{ lineHeight: 1.5 }}>
            {footer.split('\n').map((line, i) => (
                <span key={i}>
                    {line}
                    <br />
                </span>
            ))}
        </div>
    );
}
