export default function Image({
  src,
  alt,
  width,
  height,
  className,
  priority: _priority,
  ...rest
}: {
  src: string;
  alt?: string;
  width?: number;
  height?: number;
  className?: string;
  priority?: boolean;
} & React.ImgHTMLAttributes<HTMLImageElement>) {
  void _priority;
  return <img src={src} alt={alt ?? ""} width={width} height={height} className={className} {...rest} />;
}
