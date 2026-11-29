import MarketplaceBuyerPersonal from "./MarketplaceBuyerPersonal";
import MarketplaceBuyerSettings from "./MarketplaceBuyerSettings";
import {
  BadgeCheck,
  Check,
  Eye,
  EyeOff,
  KeyRound,
  LogOut,
  Pencil,
  X,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  useQueryClient,
} from "@tanstack/react-query";

import marketplaceQueryKeys from "../../lib/marketplaceQueryKeys";
import {
  displayMarketPhone,
} from "../../lib/marketPhone";
import {
  getMarketplaceMarkets,
} from "../../services/marketplaceApi";
import {
  changeMarketplaceCustomerPassword,
  updateMarketplaceCustomerDetails,
} from "../../services/marketplaceCustomerAuth";

function cleanString(value) {
  return String(value || "").trim();
}

function formatCustomerPhone(
  value,
  market,
) {
  if (!value) {
    return "Not added";
  }

  return (
    displayMarketPhone(
      value,
      market,
    ) ||
    value
  );
}

function PasswordInput({
  id,
  label,
  value,
  onChange,
  disabled,
  autoComplete,
}) {
  const [visible, setVisible] =
    useState(false);

  return (
    <label
      className="svx-customer-account-form-field"
      htmlFor={id}
    >
      <span>{label}</span>

      <div className="svx-customer-account-password-input">
        <input
          id={id}
          type={
            visible
              ? "text"
              : "password"
          }
          value={value}
          onChange={onChange}
          disabled={disabled}
          autoComplete={autoComplete}
          required
        />

        <button
          type="button"
          onClick={() =>
            setVisible(
              (current) => !current,
            )
          }
          disabled={disabled}
          aria-label={
            visible
              ? `Hide ${label.toLowerCase()}`
              : `Show ${label.toLowerCase()}`
          }
        >
          {visible ? (
            <EyeOff size={17} />
          ) : (
            <Eye size={17} />
          )}
        </button>
      </div>
    </label>
  );
}

export default function MarketplaceCustomerAccountDetails(props) {
  return props.securityOnly ? <MarketplaceBuyerSettings customer={props.customer}/> : <MarketplaceBuyerPersonal customer={props.customer}/>;
}

function MarketplaceCustomerSecurityDetails({
  customer,
  securityOnly = false,
  signingOut,
  onSignOut,
  signOutError,
}) {
  const queryClient = useQueryClient();

  const [mode, setMode] =
    useState("view");

  const [details, setDetails] =
    useState({
      name: customer?.name || "",
      phone: customer?.phone || "",
      countryCode:
        customer?.countryCode || "",
    });

  const [markets, setMarkets] =
    useState([]);

  const selectedMarket = useMemo(
    () =>
      markets.find(
        (market) =>
          market.countryCode ===
          cleanString(
            details.countryCode,
          ).toUpperCase(),
      ) || null,
    [
      details.countryCode,
      markets,
    ],
  );

  const customerMarket = useMemo(
    () =>
      markets.find(
        (market) =>
          market.countryCode ===
          cleanString(
            customer?.countryCode,
          ).toUpperCase(),
      ) || null,
    [
      customer?.countryCode,
      markets,
    ],
  );

  const [passwords, setPasswords] =
    useState({
      currentPassword: "",
      newPassword: "",
      confirmPassword: "",
    });

  const [saving, setSaving] =
    useState(false);

  const [message, setMessage] =
    useState(null);

  useEffect(() => {
    let active = true;

    getMarketplaceMarkets()
      .then((result) => {
        if (!active) return;

        setMarkets(
          Array.isArray(result?.markets)
            ? result.markets
            : [],
        );
      })
      .catch(() => {
        if (active) {
          setMarkets([]);
        }
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    setDetails({
      name: customer?.name || "",
      phone: customer?.phone || "",
      countryCode:
        customer?.countryCode || "",
    });
  }, [
    customer?.name,
    customer?.phone,
    customer?.countryCode,
  ]);

  function closeForm() {
    setMode("view");
    setMessage(null);

    setDetails({
      name: customer?.name || "",
      phone: customer?.phone || "",
      countryCode:
        customer?.countryCode || "",
    });

    setPasswords({
      currentPassword: "",
      newPassword: "",
      confirmPassword: "",
    });
  }

  async function saveDetails(event) {
    event.preventDefault();

    const name =
      cleanString(details.name);

    if (!name) {
      setMessage({
        type: "error",
        text:
          "Enter your full name.",
      });
      return;
    }

    setSaving(true);
    setMessage(null);

    try {
      const result =
        await updateMarketplaceCustomerDetails({
          name,
          phone:
            cleanString(details.phone),
          countryCode:
            cleanString(
              details.countryCode,
            ).toUpperCase(),
        });

      if (result?.customer?.id) {
        queryClient.setQueryData(
          marketplaceQueryKeys.customerSession(),
          result.customer,
        );
      }

      setMessage({
        type: "success",
        text:
          "Your account details were updated.",
      });

      setMode("view");
    } catch (error) {
      setMessage({
        type: "error",
        text:
          error?.message ||
          "We could not update your account details.",
      });
    } finally {
      setSaving(false);
    }
  }

  async function savePassword(event) {
    event.preventDefault();

    if (
      passwords.newPassword !==
      passwords.confirmPassword
    ) {
      setMessage({
        type: "error",
        text:
          "The new passwords do not match.",
      });
      return;
    }

    setSaving(true);
    setMessage(null);

    try {
      await changeMarketplaceCustomerPassword({
        currentPassword:
          passwords.currentPassword,
        newPassword:
          passwords.newPassword,
      });

      setPasswords({
        currentPassword: "",
        newPassword: "",
        confirmPassword: "",
      });

      setMessage({
        type: "success",
        text:
          "Your password was changed.",
      });

      setMode("view");
    } catch (error) {
      const problems =
        error?.data?.details?.problems;

      setMessage({
        type: "error",
        text:
          Array.isArray(problems) &&
          problems.length
            ? problems.join(" ")
            : error?.message ||
              "We could not change your password.",
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="svx-customer-account-details">
      <div className="svx-customer-account-section-heading">
        <div>
          <h2 className="ba03-sr-only">{securityOnly ? "Account settings" : "Personal information"}</h2>

          <p>
            {securityOnly ? "Login and security" : "The details used when you place an order."}
          </p>
        </div>

        {mode === "view" && securityOnly ? null : mode === "view" ? (
          <button
            type="button"
            className="svx-customer-account-edit"
            onClick={() => {
              setMessage(null);
              setMode("edit");
            }}
          >
            <Pencil size={16} />
            Edit details
          </button>
        ) : (
          <button
            type="button"
            className="svx-customer-account-edit"
            onClick={closeForm}
            disabled={saving}
          >
            <X size={16} />
            Cancel
          </button>
        )}
      </div>

      <div className="svx-customer-profile-card">
        <div className="svx-customer-profile-main">
          <span className="svx-customer-profile-icon">
            <BadgeCheck
              size={22}
              strokeWidth={2.2}
            />
          </span>

          <div>
            <h3>{customer?.name}</h3>
            <p>{customer?.email}</p>
          </div>
        </div>

        {message ? (
          <p
            className={[
              "svx-customer-account-message",
              message.type === "error"
                ? "is-error"
                : "is-success",
            ].join(" ")}
            role="status"
          >
            {message.type === "success" ? (
              <Check size={16} />
            ) : null}

            {message.text}
          </p>
        ) : null}

        {signOutError ? (
          <p className="svx-marketplace-auth-error">
            {signOutError}
          </p>
        ) : null}

        {mode === "edit" ? (
          <form
            className="svx-customer-account-form"
            onSubmit={saveDetails}
          >
            <label className="svx-customer-account-form-field">
              <span>Full name</span>

              <input
                type="text"
                value={details.name}
                onChange={(event) =>
                  setDetails(
                    (current) => ({
                      ...current,
                      name:
                        event.target.value,
                    }),
                  )
                }
                disabled={saving}
                autoComplete="name"
                required
              />
            </label>

            <label className="svx-customer-account-form-field">
              <span>Email</span>

              <input
                type="email"
                value={
                  customer?.email || ""
                }
                disabled
                readOnly
              />

              <small>
                Email changes will be added after email verification.
              </small>
            </label>

            <label className="svx-customer-account-form-field">
              <span>Country</span>

              <select
                value={details.countryCode}
                onChange={(event) =>
                  setDetails(
                    (current) => ({
                      ...current,
                      countryCode:
                        event.target.value,
                    }),
                  )
                }
                disabled={saving}
                required
              >
                {!markets.length &&
                details.countryCode ? (
                  <option
                    value={details.countryCode}
                  >
                    {details.countryCode}
                  </option>
                ) : null}

                {markets.map((market) => (
                  <option
                    key={market.countryCode}
                    value={market.countryCode}
                  >
                    {market.countryName}
                  </option>
                ))}
              </select>
            </label>

            <label className="svx-customer-account-form-field">
              <span>Phone</span>

              <input
                type="tel"
                inputMode="tel"
                value={details.phone}
                onChange={(event) =>
                  setDetails(
                    (current) => ({
                      ...current,
                      phone:
                        event.target.value,
                    }),
                  )
                }
                disabled={saving}
                autoComplete="tel"
                placeholder={
                  selectedMarket?.callingCode
                    ? `${selectedMarket.callingCode} mobile number`
                    : "Mobile number"
                }
              />

              {selectedMarket ? (
                <small>
                  Use a {selectedMarket.countryName} phone number.
                </small>
              ) : null}
            </label>

            <button
              type="submit"
              className="svx-customer-account-primary-action"
              disabled={saving}
            >
              {saving
                ? "Saving..."
                : "Save changes"}
            </button>
          </form>
        ) : mode === "password" ? (
          <form
            className="svx-customer-account-form"
            onSubmit={savePassword}
          >
            <PasswordInput
              id="marketplace-current-password"
              label="Current password"
              value={
                passwords.currentPassword
              }
              onChange={(event) =>
                setPasswords(
                  (current) => ({
                    ...current,
                    currentPassword:
                      event.target.value,
                  }),
                )
              }
              disabled={saving}
              autoComplete="current-password"
            />

            <PasswordInput
              id="marketplace-new-password"
              label="New password"
              value={
                passwords.newPassword
              }
              onChange={(event) =>
                setPasswords(
                  (current) => ({
                    ...current,
                    newPassword:
                      event.target.value,
                  }),
                )
              }
              disabled={saving}
              autoComplete="new-password"
            />

            <PasswordInput
              id="marketplace-confirm-password"
              label="Confirm new password"
              value={
                passwords.confirmPassword
              }
              onChange={(event) =>
                setPasswords(
                  (current) => ({
                    ...current,
                    confirmPassword:
                      event.target.value,
                  }),
                )
              }
              disabled={saving}
              autoComplete="new-password"
            />

            <p className="svx-customer-password-guidance">
              Use at least 8 characters with an uppercase letter,
              lowercase letter, number and symbol.
            </p>

            <button
              type="submit"
              className="svx-customer-account-primary-action"
              disabled={saving}
            >
              {saving
                ? "Changing password..."
                : "Change password"}
            </button>
          </form>
        ) : (
          <>
            {!securityOnly && <dl className="svx-customer-profile-details is-compact">
              <div><dt>Full name</dt><dd>{customer?.name || "Not added"}</dd></div>
              <div><dt>Email</dt><dd>{customer?.email || "Not added"}</dd></div>
              <div>
                <dt>Country</dt>
                <dd>
                  {customerMarket?.countryName ||
                    customer?.countryCode ||
                    "Not added"}
                </dd>
              </div>

              <div>
                <dt>Phone</dt>
                <dd>
                  {formatCustomerPhone(
                    customer?.phone,
                    customerMarket,
                  )}
                </dd>
              </div>
            </dl>}

            {securityOnly && (process.env.NEXT_PUBLIC_MARKETPLACE_CUSTOMER_OTP_ENABLED === "true" ? (
              <div className="svx-account17-security-note">
                <KeyRound size={20} aria-hidden="true" />
                <div>
                  <strong>Passwordless sign in</strong>
                  <span>We send a one-time verification code to your email when you sign in.</span>
                </div>
              </div>
            ) : (
            <div className="svx-customer-account-security">
              <div>
                <KeyRound
                  size={20}
                  aria-hidden="true"
                />

                <div>
                  <strong>Password</strong>
                  <span>
                    Change the password used to sign in.
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setMessage(null);
                  setMode("password");
                }}
              >
                Change password
              </button>
            </div>
            ))}
          </>
        )}

        {mode === "view" && securityOnly ? (
          <div className="svx-customer-profile-footer">
            <p>
              Sign out only when you have finished using this device.
            </p>

            <button
              type="button"
              className="svx-marketplace-auth-secondary"
              onClick={onSignOut}
              disabled={signingOut}
            >
              <LogOut size={17} />

              {signingOut
                ? "Signing out..."
                : "Sign out"}
            </button>
          </div>
        ) : null}
      </div>
    </section>
  );
}
