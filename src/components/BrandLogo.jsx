import React from 'react';

const BrandLogo = ({ size = 40, className = '' }) => {
  return (
    <img
      src="/immdee-logo.svg?v=4"
      alt="IMMDEE Logo"
      width={size}
      height={size}
      className={`shrink-0 select-none object-contain ${className}`}
      draggable={false}
    />
  );
};

export default BrandLogo;
