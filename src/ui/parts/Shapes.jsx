import React from 'react';
import { formatDayLong } from './format.js';

export function Bar({ width = '100%', height = 12, className = '' }) {
  return <i className={`sk${className ? ` ${className}` : ''}`} aria-hidden="true" style={{ width, height }} />;
}

export function TodayShapes({ today, stepText = 'Reading your workspace…', progress = 35, count = 6 }) {
  return (
    <>
      <section className="hero ld" aria-busy="true">
        <div className="a">
          <div>
            <p className="dim">{formatDayLong(today)}</p>
            <h2>Getting your day</h2>
          </div>
          <div role="status">
            <span className="dim">{stepText}</span>
            <div className="pb" aria-hidden="true">
              <i style={{ width: `${Math.max(8, Math.min(100, progress))}%` }} />
            </div>
          </div>
        </div>
        <div className="ch" aria-hidden="true">
          <Bar width="100%" height={104} />
        </div>
        <div className="k" style={{ '--n': 5 }}>
          {Array.from({ length: 5 }, (_, i) => (
            <div key={i}>
              <Bar width="26px" height={24} />
              <span>
                <Bar width="88px" height={12} />
              </span>
            </div>
          ))}
        </div>
      </section>

      <div className="fl">
        <Bar width="100%" height={40} />
      </div>

      <section className="cs" aria-busy="true">
        {Array.from({ length: count }, (_, i) => (
          <div className="cd pn" key={i}>
            <div className="hd">
              <span className="rn" aria-hidden="true" style={{ '--p': '0%' }}>
                <i className="sk ph" style={{ '--z': '46px', height: '46px' }} />
              </span>
              <div style={{ flex: 1 }}>
                <Bar width="120px" height={14} />
                <div style={{ height: 6 }} />
                <Bar width="150px" height={10} />
              </div>
            </div>
            <div className="kg">
              <Bar width="45%" height={16} />
              <Bar width="100%" height={12} />
            </div>
            <div className="kg">
              <Bar width="30%" height={10} />
              <Bar width="62%" height={14} />
              <Bar width="80%" height={12} />
            </div>
            <div className="kg">
              <Bar width="55%" height={10} />
              <Bar width="40%" height={10} />
            </div>
          </div>
        ))}
      </section>
    </>
  );
}

export default Bar;
