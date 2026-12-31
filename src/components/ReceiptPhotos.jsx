import { T } from "./ui";

// Every receipt photo for a delivery. Some customers pay in several transfers.
export const receiptPhotosOf = (d) => {
  let list = d.receipt_urls;
  if (typeof list === "string") { try { list = JSON.parse(list); } catch { list = null; } }
  return (Array.isArray(list) && list.length ? list : [d.receipt_url]).filter((u) => u && !u.startsWith("pending://"));
};

export default function ReceiptPhotos({ delivery, size = 70 }) {
  const photos = receiptPhotosOf(delivery);
  return (
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
      {photos.map((u, i) => (
        <a key={u} href={u} target="_blank" rel="noreferrer">
          <img src={u} alt={photos.length > 1 ? `Receipt photo ${i + 1}` : "Receipt"} style={{ width: size, height: size, objectFit: "cover", borderRadius: 8, border: `1.5px solid ${T.line}`, display: "block" }} />
        </a>
      ))}
    </div>
  );
}
