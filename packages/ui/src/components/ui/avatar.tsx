/**
 * shadcn/ui's Avatar (new-york v4), ported to Preact without Radix: the fallback shows while the
 * image is missing or fails to load.
 *
 * @module
 */

import React, { useLayoutEffect, useState } from 'preact/compat';
import { cn } from '../../lib/utils';

/** An avatar's picture: none given, one showing (or on its way), or one that didn't load. */
type AvatarPicture = 'none' | 'shown' | 'failed';

interface AvatarContextValue {
	picture: AvatarPicture;
	setPicture: (picture: AvatarPicture) => void;
}

const AvatarContext = React.createContext<AvatarContextValue>({
	picture: 'none',
	setPicture: () => {},
});

/** A round avatar holding an `AvatarImage` and an `AvatarFallback`. */
const Avatar = React.forwardRef<HTMLSpanElement, React.HTMLAttributes<HTMLSpanElement>>(
	({ className, children, ...props }, ref) => {
		// None until an AvatarImage says otherwise: one left out (a person without a picture) still gets the fallback
		const [picture, setPicture] = useState<AvatarPicture>('none');

		return (
			<span
				ref={ref}
				data-slot="avatar"
				className={cn('relative flex size-8 shrink-0 overflow-hidden rounded-full', className)}
				{...props}
			>
				<AvatarContext.Provider value={{ picture, setPicture }}>{children}</AvatarContext.Provider>
			</span>
		);
	},
);
Avatar.displayName = 'Avatar';

/** The avatar's picture; renders nothing without a `src` or once it fails to load. */
const AvatarImage = React.forwardRef<HTMLImageElement, React.ImgHTMLAttributes<HTMLImageElement>>(
	({ className, src, alt = '', ...props }, ref) => {
		const { picture, setPicture } = React.useContext(AvatarContext);

		// Before the paint, so the fallback never flashes ahead of a picture
		useLayoutEffect(() => {
			setPicture(src ? 'shown' : 'none');
			return () => setPicture('none');
		}, [src]);

		if (!src || picture === 'failed') return null;

		return (
			<img
				ref={ref}
				src={src}
				alt={alt}
				data-slot="avatar-image"
				className={cn('aspect-square size-full object-cover', className)}
				onError={() => setPicture('failed')}
				{...props}
			/>
		);
	},
);
AvatarImage.displayName = 'AvatarImage';

/** What shows (initials, an icon) while the avatar has no picture. */
const AvatarFallback = React.forwardRef<HTMLSpanElement, React.HTMLAttributes<HTMLSpanElement>>(
	({ className, ...props }, ref) => {
		const { picture } = React.useContext(AvatarContext);
		if (picture === 'shown') return null;

		return (
			<span
				ref={ref}
				data-slot="avatar-fallback"
				className={cn('flex size-full items-center justify-center rounded-full bg-muted', className)}
				{...props}
			/>
		);
	},
);
AvatarFallback.displayName = 'AvatarFallback';

export { Avatar, AvatarFallback, AvatarImage };
